import fs from 'fs';
import JSON5 from 'json5';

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

const input = `{
	subtitle: "{"text":"Hello"}"
}`;

console.log("CLEANED:");
const out = cleanSnbt(input);
console.log(out);
try {
  console.log(JSON5.parse(out));
} catch (e) {
  console.error("FAILED JSON5:", e);
}
