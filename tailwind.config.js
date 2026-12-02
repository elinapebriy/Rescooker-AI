/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Poppins', 'sans-serif'],
        serif: ['Newsreader', 'serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        pantry: {
          paper: '#FAF8F3',
          card: '#FFFFFF',
          sand: '#F2EDE2',
          ink: '#181E1B',
          muted: '#525C56',
          line: '#E2DDD2',
          leaf: '#1B5E3A',
          leafDark: '#113E26',
          terracotta: '#C84B31',
          terracottaDark: '#9A3412',
          ochre: '#D9822B',
        },
      },
    },
  },
  plugins: [],
};
