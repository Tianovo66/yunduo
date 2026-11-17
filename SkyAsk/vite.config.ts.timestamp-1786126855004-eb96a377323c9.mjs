// vite.config.ts
import { defineConfig } from "file:///D:/yun_duo/SkyAsk/node_modules/vite/dist/node/index.js";
import react from "file:///D:/yun_duo/SkyAsk/node_modules/@vitejs/plugin-react/dist/index.js";
import path from "path";
import appdevDesignMode from "file:///D:/yun_duo/SkyAsk/node_modules/@xagi/vite-plugin-design-mode/dist/index.js";
var __vite_injected_original_dirname = "D:\\yun_duo\\SkyAsk";
var vite_config_default = defineConfig({
  plugins: [
    // <!-- DEV-INJECT-START -->
    {
      name: "dev-inject",
      enforce: "post",
      // 确保在 HTML 注入阶段最后执行
      transformIndexHtml(html) {
        if (!html.includes('data-id="dev-inject-monitor"')) {
          return html.replace("</head>", `
    <script data-id="dev-inject-monitor">
      (function() {
        const remote = "/sdk/dev-monitor.js";
        const separator = remote.includes('?') ? '&' : '?';
        const script = document.createElement('script');
        script.src = remote + separator + 't=' + Date.now();
        script.dataset.id = 'dev-inject-monitor-script';
        script.defer = true;
        // \u9632\u6B62\u91CD\u590D\u6CE8\u5165
        if (!document.querySelector('[data-id="dev-inject-monitor-script"]')) {
          document.head.appendChild(script);
        }
      })();
    </script>
  
</head>`);
        }
        return html;
      }
    },
    // <!-- DEV-INJECT-END -->
    react(),
    appdevDesignMode()
  ],
  resolve: {
    alias: {
      "@": path.resolve(__vite_injected_original_dirname, "./src")
    }
  },
  server: {
    host: "0.0.0.0",
    proxy: {
      "/api": {
        target: "http://localhost:3456",
        changeOrigin: true
      }
    }
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    proxy: {
      "/api": {
        target: "http://localhost:3456",
        changeOrigin: true
      }
    }
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCJEOlxcXFx5dW5fZHVvXFxcXFNreUFza1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiRDpcXFxceXVuX2R1b1xcXFxTa3lBc2tcXFxcdml0ZS5jb25maWcudHNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfaW1wb3J0X21ldGFfdXJsID0gXCJmaWxlOi8vL0Q6L3l1bl9kdW8vU2t5QXNrL3ZpdGUuY29uZmlnLnRzXCI7aW1wb3J0IHsgZGVmaW5lQ29uZmlnIH0gZnJvbSAndml0ZSc7XG5pbXBvcnQgcmVhY3QgZnJvbSAnQHZpdGVqcy9wbHVnaW4tcmVhY3QnO1xuaW1wb3J0IHBhdGggZnJvbSAncGF0aCc7XG5pbXBvcnQgYXBwZGV2RGVzaWduTW9kZSBmcm9tICdAeGFnaS92aXRlLXBsdWdpbi1kZXNpZ24tbW9kZSc7XG5cbi8vIGh0dHBzOi8vdml0ZWpzLmRldi9jb25maWcvXG5leHBvcnQgZGVmYXVsdCBkZWZpbmVDb25maWcoe1xuICBwbHVnaW5zOiBbXG4gICAgXG4gIC8vIDwhLS0gREVWLUlOSkVDVC1TVEFSVCAtLT5cbiAge1xuICAgIG5hbWU6ICdkZXYtaW5qZWN0JyxcbiAgICBlbmZvcmNlOiAncG9zdCcsIC8vIFx1Nzg2RVx1NEZERFx1NTcyOCBIVE1MIFx1NkNFOFx1NTE2NVx1OTYzNlx1NkJCNVx1NjcwMFx1NTQwRVx1NjI2N1x1ODg0Q1xuICAgIHRyYW5zZm9ybUluZGV4SHRtbChodG1sKSB7XG4gICAgICBpZiAoIWh0bWwuaW5jbHVkZXMoJ2RhdGEtaWQ9XCJkZXYtaW5qZWN0LW1vbml0b3JcIicpKSB7XG4gICAgICAgIHJldHVybiBodG1sLnJlcGxhY2UoXCI8L2hlYWQ+XCIsIGBcbiAgICA8c2NyaXB0IGRhdGEtaWQ9XCJkZXYtaW5qZWN0LW1vbml0b3JcIj5cbiAgICAgIChmdW5jdGlvbigpIHtcbiAgICAgICAgY29uc3QgcmVtb3RlID0gXCIvc2RrL2Rldi1tb25pdG9yLmpzXCI7XG4gICAgICAgIGNvbnN0IHNlcGFyYXRvciA9IHJlbW90ZS5pbmNsdWRlcygnPycpID8gJyYnIDogJz8nO1xuICAgICAgICBjb25zdCBzY3JpcHQgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzY3JpcHQnKTtcbiAgICAgICAgc2NyaXB0LnNyYyA9IHJlbW90ZSArIHNlcGFyYXRvciArICd0PScgKyBEYXRlLm5vdygpO1xuICAgICAgICBzY3JpcHQuZGF0YXNldC5pZCA9ICdkZXYtaW5qZWN0LW1vbml0b3Itc2NyaXB0JztcbiAgICAgICAgc2NyaXB0LmRlZmVyID0gdHJ1ZTtcbiAgICAgICAgLy8gXHU5NjMyXHU2QjYyXHU5MUNEXHU1OTBEXHU2Q0U4XHU1MTY1XG4gICAgICAgIGlmICghZG9jdW1lbnQucXVlcnlTZWxlY3RvcignW2RhdGEtaWQ9XCJkZXYtaW5qZWN0LW1vbml0b3Itc2NyaXB0XCJdJykpIHtcbiAgICAgICAgICBkb2N1bWVudC5oZWFkLmFwcGVuZENoaWxkKHNjcmlwdCk7XG4gICAgICAgIH1cbiAgICAgIH0pKCk7XG4gICAgPC9zY3JpcHQ+XG4gIFxcbjwvaGVhZD5gKTtcbiAgICAgIH1cbiAgICAgIHJldHVybiBodG1sO1xuICAgIH1cbiAgfSxcbiAgLy8gPCEtLSBERVYtSU5KRUNULUVORCAtLT5cbiAgXG4gICAgcmVhY3QoKSxcbiAgICAgIGFwcGRldkRlc2lnbk1vZGUoKVxuICBdLFxuICByZXNvbHZlOiB7XG4gICAgYWxpYXM6IHtcbiAgICAgICdAJzogcGF0aC5yZXNvbHZlKF9fZGlybmFtZSwgJy4vc3JjJyksXG4gICAgfSxcbiAgfSxcbiAgc2VydmVyOiB7XG4gICAgaG9zdDogJzAuMC4wLjAnLFxuICAgIHByb3h5OiB7XG4gICAgICAnL2FwaSc6IHtcbiAgICAgICAgdGFyZ2V0OiAnaHR0cDovL2xvY2FsaG9zdDozNDU2JyxcbiAgICAgICAgY2hhbmdlT3JpZ2luOiB0cnVlLFxuICAgICAgfSxcbiAgICB9LFxuICB9LFxuICBwcmV2aWV3OiB7XG4gICAgaG9zdDogJzAuMC4wLjAnLFxuICAgIHBvcnQ6IDQxNzMsXG4gICAgcHJveHk6IHtcbiAgICAgICcvYXBpJzoge1xuICAgICAgICB0YXJnZXQ6ICdodHRwOi8vbG9jYWxob3N0OjM0NTYnLFxuICAgICAgICBjaGFuZ2VPcmlnaW46IHRydWUsXG4gICAgICB9LFxuICAgIH0sXG4gIH0sXG59KTtcbiJdLAogICJtYXBwaW5ncyI6ICI7QUFBMk8sU0FBUyxvQkFBb0I7QUFDeFEsT0FBTyxXQUFXO0FBQ2xCLE9BQU8sVUFBVTtBQUNqQixPQUFPLHNCQUFzQjtBQUg3QixJQUFNLG1DQUFtQztBQU16QyxJQUFPLHNCQUFRLGFBQWE7QUFBQSxFQUMxQixTQUFTO0FBQUE7QUFBQSxJQUdUO0FBQUEsTUFDRSxNQUFNO0FBQUEsTUFDTixTQUFTO0FBQUE7QUFBQSxNQUNULG1CQUFtQixNQUFNO0FBQ3ZCLFlBQUksQ0FBQyxLQUFLLFNBQVMsOEJBQThCLEdBQUc7QUFDbEQsaUJBQU8sS0FBSyxRQUFRLFdBQVc7QUFBQTtBQUFBO0FBQUE7QUFBQTtBQUFBO0FBQUE7QUFBQTtBQUFBO0FBQUE7QUFBQTtBQUFBO0FBQUE7QUFBQTtBQUFBO0FBQUE7QUFBQSxRQWUzQjtBQUFBLFFBQ047QUFDQSxlQUFPO0FBQUEsTUFDVDtBQUFBLElBQ0Y7QUFBQTtBQUFBLElBR0UsTUFBTTtBQUFBLElBQ0osaUJBQWlCO0FBQUEsRUFDckI7QUFBQSxFQUNBLFNBQVM7QUFBQSxJQUNQLE9BQU87QUFBQSxNQUNMLEtBQUssS0FBSyxRQUFRLGtDQUFXLE9BQU87QUFBQSxJQUN0QztBQUFBLEVBQ0Y7QUFBQSxFQUNBLFFBQVE7QUFBQSxJQUNOLE1BQU07QUFBQSxJQUNOLE9BQU87QUFBQSxNQUNMLFFBQVE7QUFBQSxRQUNOLFFBQVE7QUFBQSxRQUNSLGNBQWM7QUFBQSxNQUNoQjtBQUFBLElBQ0Y7QUFBQSxFQUNGO0FBQUEsRUFDQSxTQUFTO0FBQUEsSUFDUCxNQUFNO0FBQUEsSUFDTixNQUFNO0FBQUEsSUFDTixPQUFPO0FBQUEsTUFDTCxRQUFRO0FBQUEsUUFDTixRQUFRO0FBQUEsUUFDUixjQUFjO0FBQUEsTUFDaEI7QUFBQSxJQUNGO0FBQUEsRUFDRjtBQUNGLENBQUM7IiwKICAibmFtZXMiOiBbXQp9Cg==
