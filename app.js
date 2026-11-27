(function () {
  'use strict';

  const { decodeQrPayload, sortDecodedItems, buildCsvExport } = window.GAuthDecoder;

  const state = {
    decodedItems: [], // { fileName, payload }
    errors: [],       // { fileName, message }
    doneUris: new Set(),
    searchQuery: '',
  };

  // DOM elements
  const networkBadge = document.getElementById('network-badge');
  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('file-input');
  const browseBtn = document.getElementById('browse-btn');
  const uriTextarea = document.getElementById('uri-textarea');
  const decodeUriBtn = document.getElementById('decode-uri-btn');

  const statusSection = document.getElementById('status-section');
  const batchWarnings = document.getElementById('batch-warnings');
  const filesList = document.getElementById('files-list');
  const clearBtn = document.getElementById('clear-btn');

  const resultsSection = document.getElementById('results-section');
  const accountCount = document.getElementById('account-count');
  const searchInput = document.getElementById('search-input');
  const exportCsvBtn = document.getElementById('export-csv-btn');
  const accountsGrid = document.getElementById('accounts-grid');

  const qrModal = document.getElementById('qr-modal');
  const modalBackdrop = document.getElementById('modal-backdrop');
  const modalClose = document.getElementById('modal-close');
  const modalTitle = document.getElementById('modal-title');
  const modalSubtitle = document.getElementById('modal-subtitle');
  const modalQr = document.getElementById('modal-qr');

  // --- Network status indicator ---
  function updateNetworkBadge() {
    if (navigator.onLine) {
      networkBadge.textContent = 'Online (disconnect recommended)';
      networkBadge.className = 'badge badge-online';
    } else {
      networkBadge.textContent = 'Offline (Secure)';
      networkBadge.className = 'badge badge-offline';
    }
  }
  window.addEventListener('online', updateNetworkBadge);
  window.addEventListener('offline', updateNetworkBadge);
  updateNetworkBadge();

  // --- QR Image Decoding ---
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Could not load image'));
      };
      img.src = url;
    });
  }

  function scanCanvasWithJsQr(img, maxDim) {
    const scale = maxDim ? Math.min(1, maxDim / Math.max(img.width, img.height)) : 1;
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    return window.jsQR(imageData.data, width, height, {
      inversionAttempts: 'attemptBoth',
    });
  }

  async function readQrFromFile(file) {
    const img = await loadImageFromFile(file);
    // Try native resolution first, then scaled passes for large/dense mobile screenshots
    const attempts = [null, 1200, 800];
    for (const maxDim of attempts) {
      const result = scanCanvasWithJsQr(img, maxDim);
      if (result && result.data) {
        return result.data;
      }
    }
    throw new Error('No QR code detected in image');
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));
    if (files.length === 0) return;

    for (const file of files) {
      try {
        const qrText = await readQrFromFile(file);
        const payload = decodeQrPayload(qrText);
        state.decodedItems.push({ fileName: file.name, payload });
      } catch (err) {
        state.errors.push({
          fileName: file.name,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    render();
  }

  function handleUriText(rawText) {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return;

    lines.forEach((line, idx) => {
      try {
        const payload = decodeQrPayload(line);
        state.decodedItems.push({
          fileName: `Pasted URI #${idx + 1}`,
          payload,
        });
      } catch (err) {
        state.errors.push({
          fileName: `Pasted URI #${idx + 1}`,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    });

    uriTextarea.value = '';
    render();
  }

  // --- QR Code SVG Generation ---
  function createQrSvg(text, cellSize = 4) {
    const qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize, margin: 2, scalable: true });
  }

  // --- Copy helper ---
  async function copyText(button, text, originalLabel) {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied!';
      setTimeout(() => {
        button.textContent = originalLabel;
      }, 1500);
    } catch {
      window.prompt('Copy manually:', text);
    }
  }

  // --- Rendering ---
  function render() {
    const hasAnything = state.decodedItems.length > 0 || state.errors.length > 0;
    statusSection.classList.toggle('hidden', !hasAnything);

    const { sortedItems, accounts, batches, duplicateCount } = sortDecodedItems(state.decodedItems);

    // Warnings (missing parts, duplicates, unreadable images)
    batchWarnings.innerHTML = '';

    for (const batch of batches) {
      if (!batch.isComplete) {
        const missingHuman = batch.missingIndices.map((i) => i + 1).join(', ');
        const div = document.createElement('div');
        div.className = 'alert alert-warning';
        div.textContent = `Batch #${batch.batchId}: missing screenshot part(s) ${missingHuman} of ${batch.batchSize}.`;
        batchWarnings.appendChild(div);
      }
    }

    if (duplicateCount > 0) {
      const div = document.createElement('div');
      div.className = 'alert alert-warning';
      div.textContent = `Skipped ${duplicateCount} duplicate QR screenshot(s).`;
      batchWarnings.appendChild(div);
    }

    for (const err of state.errors) {
      const div = document.createElement('div');
      div.className = 'alert alert-danger';
      div.textContent = `${err.fileName}: ${err.message}`;
      batchWarnings.appendChild(div);
    }

    // Sorted files list
    filesList.innerHTML = '';
    for (const item of sortedItems) {
      const chip = document.createElement('div');
      chip.className = 'file-chip';
      const partLabel =
        item.payload.kind === 'migration'
          ? `Part ${item.payload.batchIndex + 1} of ${item.payload.batchSize}`
          : 'Standard QR';
      const keysCount = item.payload.accounts.length;

      chip.innerHTML = `
        <div class="file-chip-top">
          <span class="file-chip-name" title="${escapeHtml(item.fileName)}">${escapeHtml(item.fileName)}</span>
          <span>${escapeHtml(partLabel)}</span>
        </div>
        <div class="file-chip-meta">${keysCount} key${keysCount === 1 ? '' : 's'} decoded</div>
      `;
      filesList.appendChild(chip);
    }

    // Accounts grid
    const query = state.searchQuery.trim().toLowerCase();
    const filtered = query
      ? accounts.filter(
          (a) =>
            (a.issuer || '').toLowerCase().includes(query) ||
            (a.name || '').toLowerCase().includes(query)
        )
      : accounts;

    resultsSection.classList.toggle('hidden', accounts.length === 0);
    document.body.classList.toggle('has-accounts', accounts.length > 0);
    accountCount.textContent = String(accounts.length);
    accountsGrid.innerHTML = '';

    for (const acc of filtered) {
      const card = document.createElement('article');
      card.className = 'account-card' + (state.doneUris.has(acc.uri) ? ' done' : '');

      const title = acc.issuer || acc.name || '2FA Account';
      const subtitle = acc.issuer && acc.name ? acc.name : '';

      const head = document.createElement('div');
      head.className = 'account-card-head';
      head.innerHTML = `
        <div>
          <div class="account-issuer">${escapeHtml(title)}</div>
          ${subtitle ? `<div class="account-name">${escapeHtml(subtitle)}</div>` : ''}
        </div>
        <label class="done-toggle">
          <input type="checkbox" ${state.doneUris.has(acc.uri) ? 'checked' : ''} />
          Scanned
        </label>
      `;

      const checkbox = head.querySelector('input[type="checkbox"]');
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          state.doneUris.add(acc.uri);
        } else {
          state.doneUris.delete(acc.uri);
        }
        card.classList.toggle('done', checkbox.checked);
      });

      const meta = document.createElement('div');
      meta.className = 'account-meta';
      meta.textContent = `${acc.type.toUpperCase()} · ${acc.digits} digits · ${acc.algorithm}`;

      const qrBox = document.createElement('div');
      qrBox.className = 'qr-box';
      qrBox.title = 'Click to enlarge QR code';
      qrBox.innerHTML = createQrSvg(acc.uri, 4);
      qrBox.addEventListener('click', () => openModal(title, subtitle, acc.uri));

      const actions = document.createElement('div');
      actions.className = 'account-actions';

      const openLink = document.createElement('a');
      openLink.className = 'btn btn-primary btn-sm';
      openLink.href = acc.uri;
      openLink.textContent = 'Open in Passwords';

      const copySecretBtn = document.createElement('button');
      copySecretBtn.type = 'button';
      copySecretBtn.className = 'btn btn-secondary btn-sm';
      copySecretBtn.textContent = 'Copy Secret';
      copySecretBtn.addEventListener('click', () => copyText(copySecretBtn, acc.secret, 'Copy Secret'));

      const copyUriBtn = document.createElement('button');
      copyUriBtn.type = 'button';
      copyUriBtn.className = 'btn btn-secondary btn-sm';
      copyUriBtn.textContent = 'Copy URI';
      copyUriBtn.addEventListener('click', () => copyText(copyUriBtn, acc.uri, 'Copy URI'));

      actions.append(openLink, copySecretBtn, copyUriBtn);
      card.append(head, meta, qrBox, actions);
      accountsGrid.appendChild(card);
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // --- Modal ---
  function openModal(title, subtitle, uri) {
    modalTitle.textContent = title;
    modalSubtitle.textContent = subtitle;
    modalQr.innerHTML = createQrSvg(uri, 6);
    qrModal.classList.remove('hidden');
  }

  function closeModal() {
    qrModal.classList.add('hidden');
  }

  modalBackdrop.addEventListener('click', closeModal);
  modalClose.addEventListener('click', closeModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !qrModal.classList.contains('hidden')) {
      closeModal();
    }
  });

  // --- Event Listeners ---
  browseBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', (e) => {
    handleFiles(e.target.files);
    fileInput.value = '';
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('drag-over');
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    handleFiles(e.dataTransfer.files);
  });

  // Paste screenshot from clipboard
  document.addEventListener('paste', (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);

    if (imageFiles.length > 0) {
      e.preventDefault();
      handleFiles(imageFiles);
    }
  });

  decodeUriBtn.addEventListener('click', () => handleUriText(uriTextarea.value));

  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    render();
  });

  clearBtn.addEventListener('click', () => {
    state.decodedItems = [];
    state.errors = [];
    state.doneUris.clear();
    state.searchQuery = '';
    searchInput.value = '';
    render();
  });

  exportCsvBtn.addEventListener('click', () => {
    const { accounts } = sortDecodedItems(state.decodedItems);
    if (accounts.length === 0) return;

    const csv = buildCsvExport(accounts);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'apple-passwords-2fa-export.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
})();
