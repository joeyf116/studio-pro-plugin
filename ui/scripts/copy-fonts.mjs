// Copies alphaTab's Bravura music font into public/font so Vite ships it.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@coderline', 'alphatab', 'dist', 'font');
const dest = join(root, 'public', 'font');

mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log(`copied alphaTab fonts to ${dest}`);
