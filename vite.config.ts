import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), reactRouter()],
  resolve: {
    tsconfigPaths: true,
  },
  // Bundle the icons the server renders into the server build, so the 50 MB
  // lucide-react package is not needed at runtime (smaller Docker image).
  ssr: {
    noExternal: ["lucide-react"],
  },
});
