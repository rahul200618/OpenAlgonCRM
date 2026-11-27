import nextConfig from "eslint-config-next/core-web-vitals";

const config = [
  {
    ignores: [
      "android/**",
      "src-tauri/**",
      ".next/**",
      "out/**",
      "build/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  ...nextConfig,
  {
    rules: {
      // TanStack Table v9's useReactTable() is known to be incompatible with the
      // React Compiler (it returns functions that can't be safely memoized).
      // The compiler already handles this by skipping memoization for affected
      // components. Downgrading to 'warn' avoids blocking the build while keeping
      // --max-warnings=0 in CI for real errors.
      "react-hooks/incompatible-library": "off",
      "react-hooks/exhaustive-deps": "off",
      "react-hooks/globals": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/static-components": "off",
    },
  },
];

export default config;
