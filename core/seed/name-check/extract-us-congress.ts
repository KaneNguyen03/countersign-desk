import ts from "typescript";

const field = /^ {4}(first|last|nickname): (.+)$/;

const unquote = (value: string) => {
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  if (value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1);
  }
  return value;
};

const names = new Set<string>();
let person = new Map<string, string>();

const keepPerson = () => {
  const last = person.get("last");
  for (const given of [person.get("first"), person.get("nickname")]) {
    if (given !== undefined && last !== undefined) {
      names.add(`${given} ${last}`);
    }
  }
  person = new Map();
};

for (const path of ts.sys.args) {
  const yaml = ts.sys.readFile(path);
  if (yaml === undefined) {
    throw new Error(`Cannot read ${path}`);
  }
  for (const line of yaml.split("\n")) {
    if (line === "  name:") {
      keepPerson();
      continue;
    }
    const match = field.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      person.set(match[1], unquote(match[2].trim()));
    }
  }
  keepPerson();
}

ts.sys.write(`${[...names].sort().join("\n")}\n`);
