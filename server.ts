import express from 'express';
import multer from 'multer';
import AdmZip from 'adm-zip';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import fs from 'fs';
import JSON5 from 'json5';

const app = express();
const upload = multer({ storage: multer.memoryStorage() });

// SNBT Processing Logic (Ported from Python)
function cleanText(text: any): string {
  if (Array.isArray(text)) {
    text = text.join(' ');
  }
  if (typeof text !== 'string') {
    return String(text);
  }
  // Remove Minecraft color codes (§ and &# hex)
  text = text.replace(/§[0-9a-fk-or]/g, '');
  text = text.replace(/&#[0-9a-fA-F]{6}/g, '');
  // Remove JSON string escaped formatting
  text = text.replace(/\{"text":/g, '').replace(/\s*"\}/g, '').replace(/"/g, '');
  return text.trim();
}

function cleanSnbt(content: string): string {
  content = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  content = content.replace(/\/\/.*$/gm, '');
  content = content.replace(/\b([-+]?\d*\.?\d+)[Ldfbs]\b/g, '$1');
  content = content.replace(/\[[ILBDFS];/gi, '[');
  
  content = content.replace(/""OBSERVE.", "ASSESS.", "REPORT." 📝\\"nTRANSACTION", "PARAMETERS", "WITHIN", "RANGE." ⚙️\\"nMUTUAL", "BENEFIT", "CALCULATED." 🔧\\""/g, 
    '\\"OBSERVE. ASSESS. REPORT.\\" 📝\\\\nTRANSACTION PARAMETERS WITHIN RANGE. ⚙️\\\\nMUTUAL BENEFIT CALCULATED. 🔧\\"');

  content = content.replace(/""useful"", inefficient, or/g, '\\"useful\\", inefficient, or');
  content = content.replace(/""manual collection"", automation,/g, '\\"manual collection\\", automation,');

  // 4. Quote unquoted keys
  content = content.replace(/(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(?<=[{,\s\n]|^)([\w.-]+)(?=\s*:)/g, (match, p1) => {
    if (p1 !== undefined) {
      return `"${p1}"`;
    }
    return match;
  });

  // 5. Handle strings with unescaped internal quotes (custom parser logic)
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    
    // We only want to process the string VALUE.
    // A string value either comes after a colon, after a bracket, or it's a standalone array element.
    let valStartIndex = -1;
    let quoteChar = '"';
    
    // Check if it's a key-value pair
    const colonMatch = line.match(/(?:"[^"]+"|[\w.-]+)\s*:\s*(["'])/);
    if (colonMatch) {
      valStartIndex = colonMatch.index! + colonMatch[0].length - 1;
      quoteChar = colonMatch[1];
    } else {
      // Check if it's an array start or standalone element
      const arrayMatch = line.match(/^\s*(?:\[\s*)?(["'])/);
      if (arrayMatch && !line.includes(': ')) {
        valStartIndex = arrayMatch.index! + arrayMatch[0].length - 1;
        quoteChar = arrayMatch[1];
      }
    }
    
    if (valStartIndex !== -1) {
      // Skip if nested object string format
      if (line.trim().startsWith('{') || line.match(/[{}]/)) continue;
      
      const prefix = line.substring(0, valStartIndex);
      const rest = line.substring(valStartIndex);
      
      const firstQuoteIdx = 0;
      let lastQuoteIdx = rest.lastIndexOf(quoteChar);
      
      if (lastQuoteIdx > firstQuoteIdx) {
        const inner = rest.substring(firstQuoteIdx + 1, lastQuoteIdx);
        if (inner.includes('"') || inner.includes("'")) {
          const cleanedInner = inner.replace(/\\"/g, '"').replace(/"/g, '\\"');
          line = prefix + `"` + cleanedInner + `"` + rest.substring(lastQuoteIdx + 1);
          lines[i] = line;
        }
      }
    }
  }
  content = lines.join('\n');

  // 6. Handle unquoted string values (after colon)
  content = content.replace(/(?:"(?:[^"\\]|\\.)*")|:\s*([^"{}\[\]\s,][^{}\[\]\n,]*)(?=[,\n\]\}]|$)/g, (match, p1) => {
    if (p1 !== undefined) {
      const trimmed = p1.trim();
      const lower = trimmed.toLowerCase();
      if (['true', 'false', 'null'].includes(lower)) return `: ${trimmed}`;
      if (!isNaN(Number(trimmed)) && trimmed !== '') return `: ${trimmed}`;
      return `: "${trimmed.replace(/"/g, '\\"')}"`;
    }
    return match;
  });

  // 7. Quote all remaining unquoted words (keys, hex IDs in arrays, etc.)
  content = content.replace(/(?:"(?:[^"\\]|\\.)*")|([a-zA-Z_][\w.\-\/]*|[0-9]+[a-zA-Z_][\w.\-\/]*)/g, (match, p1) => {
    if (p1 !== undefined) {
      const lower = p1.toLowerCase();
      if (['true', 'false', 'null'].includes(lower)) return match;
      if (!isNaN(Number(p1))) return match;
      return `"${p1}"`;
    }
    return match;
  });

  // 8. Add missing commas
  content = content.replace(/(?:"(?:[^"\\]|\\.)*")|(?<=[}\]"']|\d|true|false)\s*\n\s*(?=["\w.\[{])/g, (match) => {
    if (match.startsWith('"')) return match;
    return ',\n';
  });
  content = content.replace(/(?:"(?:[^"\\]|\\.)*")|(?<=[}\]"']|\d|true|false)(?!\s*,)\s+(?=["\w.\[{])/g, (match) => {
    if (match.startsWith('"')) return match;
    return ', ';
  });

  content = content.replace(/,\s*([\]\}])/g, '$1');
  content = content.replace(/,\s*,/g, ',');
  
  return content;
}

function extractTasks(tasks: any[]): any[] {
  if (!Array.isArray(tasks)) return [];
  return tasks.map(t => {
    const taskType = t.type || 'unknown';
    const details: any = {
      type: taskType,
      title: cleanText(t.title || ''),
      item: t.item || '',
      count: t.count || 1,
      advancement: t.advancement || '',
      criterion: t.criterion || ''
    };
    // Filter out empty values
    return Object.fromEntries(Object.entries(details).filter(([_, v]) => v !== ''));
  });
}

app.post('/api/convert', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  const logFile = path.join(process.cwd(), 'processing_errors.log');
  fs.writeFileSync(logFile, `--- New Processing Run at ${new Date().toISOString()} ---\n`);

  function logError(msg: string) {
    console.error(msg);
    fs.appendFileSync(logFile, msg + '\n');
  }

  console.log(`Received file: ${req.file.originalname} (${req.file.size} bytes)`);

  try {
    const zip = new AdmZip(req.file.buffer);
    const zipEntries = zip.getEntries();
    
    const questMap: Record<string, any> = {};
    const chapters: any[] = [];
    const groups: Record<string, string> = {};

    console.log(`ZIP contains ${zipEntries.length} entries`);

    // 1. Parse Groups (Look for chapter_groups.snbt anywhere in the zip)
    const groupsEntry = zipEntries.find(e => e.entryName.endsWith('chapter_groups.snbt') && !e.isDirectory);
    if (groupsEntry) {
      try {
        console.log(`Found groups file: ${groupsEntry.entryName}`);
        const content = groupsEntry.getData().toString('utf8');
        const jsonStr = cleanSnbt(content);
        const data = JSON5.parse(jsonStr);
        if (data && data.chapter_groups) {
          data.chapter_groups.forEach((g: any) => {
            groups[g.id] = g.title;
          });
          console.log(`Parsed ${data.chapter_groups.length} chapter groups`);
        }
      } catch (e) {
        logError(`Error parsing groups (${groupsEntry.entryName}): ${e}`);
      }
    }

    // 2. Parse Chapters (More inclusive: look for any .snbt that looks like a chapter)
    zipEntries.forEach(entry => {
      const isSnbt = entry.entryName.toLowerCase().endsWith('.snbt');
      const isGroupFile = entry.entryName.endsWith('chapter_groups.snbt');
      
      if (isSnbt && !isGroupFile && !entry.isDirectory) {
        try {
          const content = entry.getData().toString('utf8');
          const jsonStr = cleanSnbt(content);
          let data;
          try {
            data = JSON5.parse(jsonStr);
          } catch (jsonError: any) {
            logError(`\n[ERROR] JSON5 Parse Error in ${entry.entryName}: ${jsonError.message}`);
            
            // Extract a snippet around the error if possible
            const lineNum = jsonError.lineNumber || 1;
            const lines = jsonStr.split('\n');
            const startLine = Math.max(0, lineNum - 3);
            const endLine = Math.min(lines.length, lineNum + 2);
            logError(`  At snippet:\n${lines.slice(startLine, endLine).join('\n')}`);
            
            // Write the failed string to a file for manual inspection
            const safeName = path.basename(entry.entryName, '.snbt').replace(/[^a-zA-Z0-9]/g, '_');
            const failedFilePath = path.join(process.cwd(), `quests_${safeName}_failed.json5`);
            fs.writeFileSync(failedFilePath, jsonStr);
            logError(`  -> Wrote failed JSON5 to ${failedFilePath}`);
            
            const originalFilePath = path.join(process.cwd(), `quests_${safeName}_original.snbt`);
            fs.writeFileSync(originalFilePath, content);
            logError(`  -> Wrote original SNBT to ${originalFilePath}`);
            
            return; 
          }
          
          // A chapter must have an ID and usually has quests or quest_links
          if (!data || !data.id) {
            console.log(`Skipping ${entry.entryName}: No top-level 'id' found. (Found keys: ${Object.keys(data || {}).join(', ')})`);
            return;
          }

          // If it doesn't have quests or quest_links, it might be a different type of config file
          if (!data.quests && !data.quest_links) {
            console.log(`Skipping ${entry.entryName}: No 'quests' or 'quest_links' array found.`);
            return;
          }

          const chapterInfo: any = {
            chapter_id: data.id,
            filename: path.basename(entry.entryName),
            title: cleanText(data.title || path.basename(entry.entryName, '.snbt')),
            group: groups[data.group] || 'Default',
            quests: [],
            links: []
          };

          console.log(`Processing chapter: ${chapterInfo.title} (${entry.entryName})`);

          // Process Quests
          (data.quests || []).forEach((q: any) => {
            const questNode = {
              id: q.id,
              title: cleanText(q.title || ''),
              subtitle: cleanText(q.subtitle || ''),
              dependencies: q.dependencies || [],
              dependency_requirement: q.dependency_requirement || 'all_completed',
              tasks: extractTasks(q.tasks || []),
              rewards: q.rewards || [],
              can_repeat: q.can_repeat || false,
              x: q.x || 0,
              y: q.y || 0
            };
            chapterInfo.quests.push(questNode);
            questMap[q.id] = questNode;
          });

          // Process Links
          (data.quest_links || []).forEach((link: any) => {
            chapterInfo.links.push({
              id: link.id,
              linked_quest_id: link.linked_quest,
              x: link.x,
              y: link.y
            });
          });

          chapters.push(chapterInfo);
        } catch (e) {
          logError(`Unexpected error parsing chapter ${entry.entryName}: ${e}`);
        }
      }
    });

    console.log(`Successfully processed ${chapters.length} chapters and ${Object.keys(questMap).length} quests`);

    const fullGraph = {
      metadata: {
        format: "Full Quest Graph",
        total_chapters: chapters.length,
        total_quests: Object.keys(questMap).length
      },
      chapters: chapters
    };

    // Create output zip
    const outZip = new AdmZip();
    outZip.addFile('quest_tree_full.json', Buffer.from(JSON.stringify(fullGraph, null, 4), 'utf8'));

    // The user requested: "Ensuring that the converted quest data is correctly written into the output zip file, not placeholder schema data."
    // Let's add individual chapters back in json mode
    chapters.forEach(chap => {
      // Put them in a 'chapters' folder inside the zip for neatness
      const baseFn = chap.filename.replace('.snbt', '.json');
      outZip.addFile(`chapters/${baseFn}`, Buffer.from(JSON.stringify(chap, null, 4), 'utf8'));
    });
    
    // Also include the processing log in the output zip!
    if (fs.existsSync(logFile)) {
      outZip.addFile('processing_errors.log', fs.readFileSync(logFile));
    }
    
    const buffer = outZip.toBuffer();
    
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="quest_tree_converted.zip"',
      'Content-Length': buffer.length
    });
    res.send(buffer);

  } catch (error) {
    console.error('Conversion error:', error);
    res.status(500).json({ error: 'Failed to process zip file' });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
    app.get('*', (req, res) => {
      res.sendFile(path.join(process.cwd(), 'dist/index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
