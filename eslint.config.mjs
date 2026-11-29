import nextVitals from 'eslint-config-next/core-web-vitals'

const eslintConfig = [{ ignores: ["**/*.d.mts", "lib/guard/grammar/hierarchy-parser.ts"] }, ...nextVitals]

export default eslintConfig