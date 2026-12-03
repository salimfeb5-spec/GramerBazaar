import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#effaff",
          100: "#d6f4ff",
          500: "#00AEEF",
          600: "#0077CC",
          700: "#0066aa",
          900: "#073760"
        },
        ink: "#17231d",
        cream: "#fbfaf6"
      },
      boxShadow: {
        soft: "0 12px 40px rgba(19, 51, 35, 0.08)"
      }
    }
  },
  plugins: []
};

export default config;
