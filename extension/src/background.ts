import { TAB_CHANGED } from './config.ts'

function tabChanged() {
  // Rejects when no side panel is open to receive it.
  chrome.runtime.sendMessage({ type: TAB_CHANGED }).catch(() => {})
}

// With openPanelOnActionClick, a click while the panel is open would close it. Here every click
// lets the extension read the clicked tab (activeTab) and leaves the panel open.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false })
chrome.action.onClicked.addListener((tab) => {
  void chrome.sidePanel.open({ windowId: tab.windowId })
  tabChanged()
})

chrome.tabs.onActivated.addListener(tabChanged)
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (tab.active && (change.status !== undefined || change.url !== undefined || change.title !== undefined)) { tabChanged() }
})
chrome.permissions.onAdded.addListener(tabChanged)
chrome.permissions.onRemoved.addListener(tabChanged)
