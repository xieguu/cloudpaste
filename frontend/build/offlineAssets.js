// Collect static imports transitively instead of guessing Vite-generated chunk hashes.
// Other routes, rich media and optional export tools are loaded when opened.
export function offlineAssets() {
  const required = new Set();
  const plugin = {
    name: "cloudpaste-next-offline-assets",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      required.clear();
      function visit(id) {
        if (required.has(id)) return;
        required.add(id);
        const chunk = bundle[id];
        if (chunk?.type !== "chunk") return;
        for (const dep of chunk.imports) visit(dep);
        for (const css of chunk.viteMetadata?.importedCss || []) required.add(css);
      }
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === "chunk" && (chunk.isEntry || ["MarkdownEditorView", "pwaManager"].includes(chunk.name))) {
          visit(chunk.fileName);
        }
      }
    },
  };
  const select = async (entries) => {
    if (!required.size) throw new Error("Missing application entry in offline asset graph");
    const manifest = entries.filter(({ url }) => {
      const file = url.replace(/^\//, "");
      return !file.startsWith("assets/") || file.startsWith("assets/vditor/") || required.has(file);
    });
    return { manifest, warnings: [] };
  };
  return { plugin, select };
}
