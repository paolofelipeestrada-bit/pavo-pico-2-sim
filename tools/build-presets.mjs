// Converte presets/*.txt (dumps do Betaflight) em src/sim/presets.js (para navegador e Node).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'presets');
let out = '// Gerado por tools/build-presets.mjs a partir de presets/*.txt — não edite à mão.\n';
const names = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.txt')).sort()) {
  const id = f.replace(/\.txt$/, '').replace(/[^a-z0-9]+/gi, '_').toUpperCase();
  const txt = fs.readFileSync(path.join(dir, f), 'utf8');
  out += `export const ${id} = ${JSON.stringify(txt)};\n`;
  names.push(`  ${JSON.stringify(f.replace(/\.txt$/, ''))}: ${id},`);
}
out += `export const PRESETS = {\n${names.join('\n')}\n};\n`;
fs.writeFileSync(path.join(root, 'src/sim/presets.js'), out);
console.log('src/sim/presets.js atualizado:', names.length, 'preset(s)');
