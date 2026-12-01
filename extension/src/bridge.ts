/**
 * Runs on the paired Kinetic page. When a person clicks something in Kinetic that this browser
 * should do now (Open & fill), the page posts { kineticCompanion: 'wake' } and the extension
 * checks for work at once instead of on its next 30-second tick.
 */
document.documentElement.dataset.kineticCompanion = chrome.runtime.getManifest().version;
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  if ((e.data as { kineticCompanion?: string } | null)?.kineticCompanion !== 'wake') return;
  chrome.runtime.sendMessage({ type: 'kinetic:tick' }).catch(() => {});
});
