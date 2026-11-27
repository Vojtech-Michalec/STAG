async function toggle(tabId) {
  const res = await chrome.tabs.sendMessage(tabId, { type: 'toggle' });
  if (!res || !res.ok) throw new Error('no response');
}

chrome.action.onClicked.addListener(async tab => {
  try {
    await toggle(tab.id);
  } catch {
    // Záložka byla otevřená před instalací / obnovením rozšíření -> vložit skript a zkusit znovu
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content.js'] });
      await new Promise(r => setTimeout(r, 300));
      await toggle(tab.id);
    } catch {
      chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
      chrome.action.setTitle({ tabId: tab.id, title: 'Na této stránce nevidím tabulku termínů STAG' });
      return;
    }
  }
  chrome.action.setBadgeText({ tabId: tab.id, text: '' });
  chrome.action.setTitle({ tabId: tab.id, title: 'STAG zápis' });
});
