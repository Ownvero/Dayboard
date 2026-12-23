import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral';

export const ownveroPlannerTheme = defineTheme({
  name: 'ownvero-planner',
  extends: neutralTheme,
  tokens: {
    '--color-background-body': ['#F4F4F2', '#161717'],
    '--color-background-surface': ['#FFFFFF', '#1E1F1F'],
    '--color-background-card': ['#FFFFFF', '#1E1F1F'],
    '--color-text-primary': ['#1B1C1C', '#ECECEA'],
    '--color-text-secondary': ['#5B5D5C', '#A6A8A6'],
    '--color-accent': ['#1F2121', '#ECECEA'],
    '--color-on-accent': ['#FFFFFF', '#1B1C1C'],
  },
});
