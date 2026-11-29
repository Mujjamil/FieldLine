import tseslint from "typescript-eslint";
export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/android/**",
      "**/.expo/**",
      "**/node_modules/**",
    ],
  },
  ...tseslint.configs.recommended,
);
