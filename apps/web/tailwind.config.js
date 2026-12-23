/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        ivory: '#FBF8F2',
        ink: '#17201C',
        emeraldGA: '#0F5C43',
        saffron: '#E8912D',
        staffBg: '#0E1726',
        staffCard: '#162238',
      },
      borderRadius: {
        card: '16px',
      },
    },
  },
  plugins: [],
};
