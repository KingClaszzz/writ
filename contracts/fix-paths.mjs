// On Windows, build-utils-rust resolve writes backslashes into the vendored Cargo.toml path
// dependencies. Cargo in WSL or Linux needs forward slashes. Does nothing on other systems.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const walk = (d) =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return f === "target" || f === "node_modules" ? [] : walk(p);
    return f === "Cargo.toml" ? [p] : [];
  });
for (const f of walk("dependencies")) {
  const s = readFileSync(f, "utf8");
  const t = s.replace(/path = "([^"]*)"/g, (_, p) => `path = "${p.replace(/\\+/g, "/")}"`);
  if (t !== s) writeFileSync(f, t), console.log("fixed paths in", f);
}
