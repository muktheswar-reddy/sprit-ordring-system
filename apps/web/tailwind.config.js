/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        ivory: '#F8F7F2',
        surface: '#FFFFFF',
        ink: '#18231F',
        muted: '#66736D',
        line: '#E2E5DF',
        emeraldGA: '#0F513F',
        deepGreen: '#103F32',
        softGreen: '#E7F3EC',
        saffron: '#B7791F',
        successGA: '#16834F',
        errorGA: '#C83C3C',
      },
      borderRadius: {
        card: '16px',
      },
    },
  },
  plugins: [],
};
