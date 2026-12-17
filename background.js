const BACKEND = 'http://127.0.0.1:5000';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'scrapper:get-known-batches') {
    requestKnownBatches(message.adminSecret).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === 'scrapper:save-video') {
    saveVideoToBackend(message.payload, message.adminSecret).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === 'scrapper:real-import') {
    importBatchToBackend(message.payload, message.adminSecret).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});

async function requestKnownBatches(adminSecret) {
  const response = await fetch(`${BACKEND}/admin/flr/batch-codes`, {
    method: 'GET',
    headers: { 'X-Admin-Secret': adminSecret },
    cache: 'no-store'
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Backend returned ${response.status}`);
  return { ok: true, knownBatchCodes: data.known_batch_codes || [] };
}

async function saveVideoToBackend(payload, adminSecret) {
  const response = await fetch(`${BACKEND}/admin/flr/import-video`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': adminSecret },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Backend returned ${response.status}`);
  return { ok: true, result: data };
}

async function importBatchToBackend(payload, adminSecret) {
  const response = await fetch(`${BACKEND}/admin/flr/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': adminSecret },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Backend returned ${response.status}`);
  return { ok: true, result: data };
}
