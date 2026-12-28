// Gera a versão do conector para o Safari (Mac, iPhone e iPad) a partir de conector-hospub/.
// O código é o mesmo; muda só o manifesto (fundo não persistente, exigido no iOS) e os ícones maiores para o app.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const src = path.join(root, "conector-hospub");
const out = path.join(root, "conector-safari", "extensao");
fs.rmSync(out, {recursive:true, force:true});
fs.mkdirSync(path.join(out, "icons"), {recursive:true});

for(const file of fs.readdirSync(src)){
  if(file.endsWith(".js")) fs.copyFileSync(path.join(src, file), path.join(out, file));
}
for(const file of fs.readdirSync(path.join(src, "icons"))) fs.copyFileSync(path.join(src, "icons", file), path.join(out, "icons", file));
// Ícones grandes (256 e 512) ficam prontos em conector-safari/icons (gerados a partir do favicon do Meu NIR).
for(const size of [256, 512]) fs.copyFileSync(path.join(root, "conector-safari", "icons", `icon-${size}.png`), path.join(out, "icons", `icon-${size}.png`));

const manifest = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8"));
manifest.name = "Meu NIR Conector";
manifest.description = "Liga o Meu NIR ao Visual Hospub, ao webmail do NIR e ao WhatsApp Web.";
manifest.background = {scripts:["background.js"], persistent:false};
const icons = {"16":"icons/icon-16.png","32":"icons/icon-32.png","48":"icons/icon-48.png","128":"icons/icon-128.png","256":"icons/icon-256.png","512":"icons/icon-512.png"};
manifest.icons = icons;
manifest.action = {...manifest.action, default_title:"Meu NIR Conector", default_icon:icons};
manifest.browser_specific_settings = {safari:{strict_min_version:"16.4"}};
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Extensão do Safari ${manifest.version} gerada em ${path.relative(root, out)}`);
