import { parseNbtString } from 'snbt-js';
import fs from 'fs';

const snbt = `{
	id: "1234567890ABCDEF"
	group: "0987654321FEDCBA"
	order_index: 0
	filename: "tier_01"
	title: "Tier 1"
	icon: "minecraft:dirt"
	default_quest_shape: ""
	default_hide_dependency_lines: false
	quests: [
		{
			title: "First Quest"
			x: 0.0d
			y: 0.0d
			id: "1111111111111111"
			tasks: [{
				id: "2222222222222222"
				type: "item"
				item: "minecraft:stone"
			}]
		}
	]
}`;

try {
  const result = parseNbtString(snbt);
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  console.error(e);
}
