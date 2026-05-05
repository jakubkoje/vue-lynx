#!/usr/bin/env node

import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

type Language = "js" | "ts";
type TemplateName = `vue-${Language}`;

interface ParsedArgs {
  targetDir?: string;
  template?: string;
  overwrite: boolean;
  help: boolean;
}

const dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(dirname, "..");
const require = createRequire(import.meta.url);

const { devDependencies } = require("../package.json") as {
  devDependencies: Record<string, string>;
};

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const targetName = await resolveTargetName(args.targetDir);
  const templateName = await resolveTemplateName(args.template);
  const targetDir = path.resolve(process.cwd(), targetName);

  await prepareTargetDir(targetDir, args.overwrite);
  await copyTemplate("template-common", targetDir);
  await copyTemplate(`template-${templateName}`, targetDir);
  await finalizeProject(targetDir, targetName);

  printNextSteps(targetName, targetDir);
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    overwrite: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;

    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
      continue;
    }
    if (arg === "--overwrite" || arg === "--force") {
      parsed.overwrite = true;
      continue;
    }
    if (arg === "--template" || arg === "-t") {
      parsed.template = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg.startsWith("--template=")) {
      parsed.template = arg.slice("--template=".length);
      continue;
    }
    if (!arg.startsWith("-") && !parsed.targetDir) {
      parsed.targetDir = arg;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return parsed;
}

async function resolveTargetName(
  targetDir: string | undefined
): Promise<string> {
  if (targetDir) return targetDir;
  if (!process.stdin.isTTY) return "vue-lynx-app";

  const answer = await prompt("Project name", "vue-lynx-app");
  return answer || "vue-lynx-app";
}

async function resolveTemplateName(
  template: string | undefined
): Promise<TemplateName> {
  if (template) {
    if (template === "vue") return "vue-ts";
    if (template === "vue-ts" || template === "vue-js") return template;
    throw new Error(
      `Unsupported template "${template}". Use "vue-ts" or "vue-js".`
    );
  }

  if (!process.stdin.isTTY) return "vue-ts";

  const answer = (
    await prompt("Select language: TypeScript or JavaScript", "TypeScript")
  ).toLowerCase();
  if (answer === "js" || answer === "javascript") return "vue-js";
  return "vue-ts";
}

async function prepareTargetDir(
  targetDir: string,
  overwrite: boolean
): Promise<void> {
  const existingEntries = await fs.readdir(targetDir).catch((error) => {
    if (isNodeError(error, "ENOENT")) return [];
    throw error;
  });

  if (existingEntries.length === 0) {
    await fs.mkdir(targetDir, { recursive: true });
    return;
  }

  const shouldOverwrite =
    overwrite ||
    (process.stdin.isTTY &&
      (await confirm(
        `Directory "${targetDir}" is not empty. Continue and overwrite files?`
      )));

  if (!shouldOverwrite) {
    throw new Error(`Target directory is not empty: ${targetDir}`);
  }
}

async function copyTemplate(
  templateDir: string,
  targetDir: string
): Promise<void> {
  const sourceDir = path.join(packageRoot, templateDir);
  await copyDir(sourceDir, targetDir);
}

async function copyDir(sourceDir: string, targetDir: string): Promise<void> {
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  await fs.mkdir(targetDir, { recursive: true });

  for (const entry of entries) {
    const sourcePath = path.join(sourceDir, entry.name);
    const targetName = entry.name === "gitignore" ? ".gitignore" : entry.name;
    const targetPath = path.join(targetDir, targetName);

    if (entry.isDirectory()) {
      await copyDir(sourcePath, targetPath);
      continue;
    }

    if (entry.isFile()) {
      await fs.copyFile(sourcePath, targetPath);
    }
  }
}

async function finalizeProject(
  targetDir: string,
  targetName: string
): Promise<void> {
  const packageJsonPath = path.join(targetDir, "package.json");
  const packageJson = JSON.parse(
    await fs.readFile(packageJsonPath, "utf-8")
  ) as {
    name: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  packageJson.name = toPackageName(path.basename(targetName));
  replaceVersions(packageJson.dependencies);
  replaceVersions(packageJson.devDependencies);

  await fs.writeFile(
    packageJsonPath,
    `${JSON.stringify(packageJson, null, 2)}\n`
  );
}

function replaceVersions(
  dependencies: Record<string, string> | undefined
): void {
  if (!dependencies) return;
  for (const name of Object.keys(dependencies)) {
    if (
      devDependencies[name] &&
      !devDependencies[name].startsWith("workspace:")
    ) {
      dependencies[name] = devDependencies[name]!;
    }
  }
}

function toPackageName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/^[._]/, "")
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "vue-lynx-app"
  );
}

async function prompt(message: string, defaultValue: string): Promise<string> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = await rl.question(`${message} (${defaultValue}): `);
    return answer.trim() || defaultValue;
  } finally {
    rl.close();
  }
}

async function confirm(message: string): Promise<boolean> {
  const answer = await prompt(message, "No");
  return answer.toLowerCase() === "y" || answer.toLowerCase() === "yes";
}

function printHelp(): void {
  console.info(`Usage: create-vue-lynx [project-name] [options]

Options:
  -t, --template <vue-ts|vue-js>  Project template
      --overwrite                 Allow writing into a non-empty directory
  -h, --help                      Show this help
`);
}

function printNextSteps(targetName: string, targetDir: string): void {
  const relative = path.relative(process.cwd(), targetDir) || ".";
  console.info(`Created Vue Lynx project in ${relative}`);
  console.info("");
  console.info("Next steps:");
  if (relative !== ".") {
    console.info(`  cd ${targetName}`);
  }
  console.info("  pnpm install");
  console.info("  pnpm dev");
}

function isNodeError(error: unknown, code: string): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`create-vue-lynx: ${message}`);
  process.exitCode = 1;
});
