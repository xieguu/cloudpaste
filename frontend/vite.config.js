// Modified for this independent distribution. See NOTICE and CHANGELOG.md.
import { defineConfig, loadEnv } from "vite";
import { readFileSync } from "node:fs";
import { offlineAssets } from "./build/offlineAssets.js";
import vue from "@vitejs/plugin-vue";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath, URL } from "node:url";
import Icons from "unplugin-icons/vite";
import Components from "unplugin-vue-components/vite";
import IconsResolver from "unplugin-icons/resolver";

// https://vitejs.dev/config/
export default defineConfig(({ command, mode }) => {
  // 加载环境变量
  const env = loadEnv(mode, process.cwd(), "");

  // 统一版本管理
  const APP_VERSION = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
  const offline = offlineAssets();
  const isDev = command === "serve";
  const enablePwa = command === "build";

  // 打印构建信息（仅在显式开启时）
  if (env.VITE_PRINT_BUILD_INFO === "1" || env.VITE_PRINT_BUILD_INFO === "true") {
    console.log("Vite构建信息:", {
      VITE_BACKEND_URL: env.VITE_BACKEND_URL || "未设置",
      VITE_APP_ENV: env.VITE_APP_ENV || "未设置",
      APP_VERSION: APP_VERSION,
      MODE: mode,
      COMMAND: command,
    });
  }

  const foliatePdfStubPath = fileURLToPath(new URL("./src/vendor/foliate-js/pdf.js", import.meta.url));

  // foliate-js 的 view.js 会动态 import('./pdf.js')，但其 pdf.js 使用了 Vite 不兼容的 glob。
  // CloudPaste 自身已有 PDF 预览，不需要 foliate-js 的 PDF 支持，因此把它替换为 stub，避免构建失败。
  const foliatePdfStubPlugin = () => ({
    name: "cloudpaste-foliate-pdf-stub",
    enforce: "pre",
    resolveId(source, importer) {
      if (source !== "./pdf.js") return null;
      if (!importer) return null;
      if (importer.replaceAll("\\\\", "/").includes("/node_modules/foliate-js/view.js")) {
        return foliatePdfStubPath;
      }
      return null;
    },
  });

  return {
    base: '/',
    define: {
      __APP_VERSION__: JSON.stringify(APP_VERSION),
      __APP_ENV__: JSON.stringify(env.VITE_APP_ENV || "production"),
      __BACKEND_URL__: JSON.stringify(env.VITE_BACKEND_URL || ""),
    },
    plugins: [
      vue(),
      offline.plugin,
      foliatePdfStubPlugin(),
      Components({
        dts: false,
        resolvers: [
          IconsResolver({
            prefix: "i",
            enabledCollections: ["mdi", "heroicons-outline", "heroicons-solid"],
          }),
        ],
      }),
      Icons({
        compiler: "vue3",
      }),
      enablePwa &&
        VitePWA({
          registerType: "autoUpdate",
          injectRegister: "auto", //自动注入更新检测代码
          devOptions: {
            enabled: false, //开发环境PWA启用
          },
        workbox: {
          globPatterns: [
            "index.html", "registerSW.js", "cloudpaste.svg",
            "assets/*.{js,css}", "assets/vditor/*/dist/index.{min.js,css}",
            "assets/vditor/*/dist/js/{lute,icons}/*.js",
            "assets/vditor/*/dist/js/i18n/{zh_CN,en_US}.js",
            "assets/vditor/*/dist/css/content-theme/{light,dark}.css",
            "assets/vditor/*/dist/js/highlight.js/styles/{github,vs2015}.min.css",
          ],
          manifestTransforms: [offline.select],
          ignoreURLParametersMatching: [/^v$/],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          navigateFallback: "index.html",
          navigateFallbackAllowlist: [/^\/$/, /^\/upload$/, /^\/admin/, /^\/paste\/.+/, /^\/file\/.+/, /^\/mount-explorer/],

          // 集成自定义Service Worker代码以支持Background Sync API
          importScripts: ["/sw-background-sync.js"],

          // Only immutable, same-origin application assets may be cached on demand.
          // Do not store API responses, account data, signed URLs or user media here.
          runtimeCaching: [{
            urlPattern: ({ url, request }) =>
              url.origin === self.location.origin &&
              url.pathname.startsWith("/assets/") &&
              (!url.search || /^\?v=[0-9.]+$/.test(url.search)) &&
              !request.headers.has("Authorization") &&
              !request.headers.has("Range") &&
              /\.(?:js|css|woff2?|ttf|wasm|png|svg)$/i.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "cloudpaste-assets-v2",
              expiration: { maxEntries: 180, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          }],
        },
        includeAssets: ["favicon.ico", "apple-touch-icon.png", "robots.txt"],
        manifest: {
          name: "CloudPaste",
          short_name: "CloudPaste",
          description: "安全分享您的内容，支持 Markdown 编辑和文件上传",
          theme_color: "#0ea5e9",
          background_color: "#ffffff",
          display: "standalone",
          orientation: "portrait-primary",
          scope: "/",
          start_url: "/",
          lang: "zh-CN",
          categories: ["productivity", "utilities"],
          icons: [
            {
              src: "icons/icons-32.png",
              sizes: "32x32",
              type: "image/png",
            },
            {
              src: "icons/icon-96.png",
              sizes: "96x96",
              type: "image/png",
            },
            {
              src: "icons/icon-192.png",
              sizes: "192x192",
              type: "image/png",
            },
            {
              src: "icons/icon-512.png",
              sizes: "512x512",
              type: "image/png",
            },
            {
              src: "icons/icon-512-maskable.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
          shortcuts: [
            {
              name: "文件上传",
              short_name: "上传",
              description: "快速上传文件",
              url: "/upload",
              icons: [
                {
                  src: "icons/shortcut-upload-96.png",
                  sizes: "96x96",
                },
              ],
            },
          ],
        },
        }),
    ].filter(Boolean),
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: {
      port: 3000,
      open: true,
      // 设置代理 - 仅在本地开发模式下使用
      proxy: {
        // 当 VITE_BACKEND_URL 为本地地址时，将请求代理到本地worker
        "/api": {
          target: env.VITE_BACKEND_URL || "http://localhost:8787",
          changeOrigin: true,
          secure: false,
          // 打印代理日志
          configure: (proxy, _options) => {
            proxy.on("error", (err, _req, _res) => {
              console.log("代理错误", err);
            });
          },
        },
      },
    },
    // foliate-js 的部分模块（例如 pdf.js）使用了 top-level await。
    // 为了让 Vite/esbuild 在 dev 与 build 阶段都能正常处理，我们将 target 提升到 ES2022。
    esbuild: {
      target: "es2022",
    },
    optimizeDeps: {
      include: ["vue-i18n", "chart.js", "qrcode", "mime-db", "docx-preview"],
      // 跳过预构建，让 Vite 按原始 ESM 处理
      exclude: ["foliate-js"],
      esbuildOptions: {
        target: "es2022",
      },
    },
    build: {
      outDir: 'dist', // 显式指定输出目录
      target: "es2022",
      minify: "terser",
      terserOptions: {
        compress: {
          pure_funcs: ["console.log"],
        },
      },
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          manualChunks: {
            // 将大型库分离到单独的 chunk
            "vendor-vue": ["vue", "vue-router", "vue-i18n"],
            "vendor-charts": ["chart.js", "vue-chartjs"],
            // Keep the Vue runtime together, and let dynamic import boundaries
            // split the individual viewers, QR encoder and export libraries.
          },
        },
      },
    },
  };
});
