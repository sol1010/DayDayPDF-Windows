import { createSettingsAdapter } from '../adapters/settings-adapter.js';
import { applyThemePreferences, readThemePreferences } from './theme-preferences.js';

let settings;
try { settings = createSettingsAdapter(window.localStorage); } catch {}
applyThemePreferences(document.documentElement, readThemePreferences(settings));
