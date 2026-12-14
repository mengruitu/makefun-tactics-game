import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { buildDossier } from './vendor/makefun-game.ts';

const repositoryRoot = fileURLToPath(new URL('.', import.meta.url));
const outputDirectory = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');
mkdirSync(outputDirectory, { recursive: true });
const gameSource = join(repositoryRoot, 'game');
const screenshotSource = join(repositoryRoot, 'screenshots');
const gameOutput = join(outputDirectory, 'game');
const screenshotOutput = join(outputDirectory, 'screenshots');
cpSync(gameSource, gameOutput, { recursive: true, force: true });
cpSync(screenshotSource, screenshotOutput, { recursive: true, force: true });

const dossier = buildDossier(outputDirectory, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000
});
writeFileSync(join(outputDirectory, 'dossier.json'), dossier);
