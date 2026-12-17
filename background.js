const BACKEND = 'http://127.0.0.1:5000';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'scrapper:real-import') {
    importBatch(message.payload).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === 'scrapper:save-video') {
    saveVideoToBackend(message.payload).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});

async function importBatch(payload) {
  const response = await fetch(`${BACKEND}/admin/flr/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Backend returned ${response.status}`);
  return { ok: true, result: data };
}

async function saveVideoToBackend(payload) {
  const response = await fetch(`${BACKEND}/temp-upload/video`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Backend returned ${response.status}`);
  return { ok: true, result: data };
}
