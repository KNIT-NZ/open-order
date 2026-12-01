import nextVitals from 'eslint-config-next/core-web-vitals'

const eslintConfig = [{ ignores: ["**/*.d.mts"] }, ...nextVitals]

export default eslintConfig