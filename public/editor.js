(() => {
  const editor = document.getElementById('editor');
  const filenameInput = document.getElementById('filenameInput');
  const saveBtn = document.getElementById('saveBtn');
  const newBtn = document.getElementById('newBtn');
  const openBtn = document.getElementById('openBtn');
  const syncStatus = document.getElementById('syncStatus');
  const userList = document.getElementById('userList');
  const wordCount = document.getElementById('wordCount');
  const charCount = document.getElementById('charCount');
  const lineCount = document.getElementById('lineCount');
  const fileStatus = document.getElementById('fileStatus');
  const myNameInput = document.getElementById('myName');
  const openModal = document.getElementById('openModal');
  const fileList = document.getElementById('fileList');
  const modalCancel = document.getElementById('modalCancel');
  const noticesEl = document.getElementById('notices');

  let ws = null;
  let myId = null;
  let isRemoteUpdate = false;
  let sendTimeout = null;
  let lastSavedContent = '';
  let reconnectDelay = 1000;

  // --- WebSocket ---

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);

    ws.addEventListener('open', () => {
      setSyncStatus('connected');
      reconnectDelay = 1000;
    });

    ws.addEventListener('close', () => {
      setSyncStatus('disconnected');
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 10000);
    });

    ws.addEventListener('error', () => setSyncStatus('disconnected'));

    ws.addEventListener('message', (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      handleMessage(msg);
    });
  }

  function send(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  // --- Message handling ---

  function handleMessage(msg) {
    switch (msg.type) {
      case 'init':
        myId = msg.myId;
        loadDocument(msg.content, msg.filename);
        lastSavedContent = msg.content;
        renderUsers(msg.users);
        break;

      case 'load':
        loadDocument(msg.content, msg.filename);
        lastSavedContent = msg.content;
        showNotice(`Opened: ${msg.filename}`);
        break;

      case 'edit':
        if (msg.from !== myId) {
          applyRemoteEdit(msg.content);
        }
        break;

      case 'saved':
        lastSavedContent = editor.value;
        setFileStatus(`Saved: ${msg.filename}`, true);
        break;

      case 'users':
        renderUsers(msg.users);
        break;

      case 'notice':
        showNotice(msg.text);
        break;
    }
  }

  function loadDocument(content, filename) {
    isRemoteUpdate = true;
    editor.value = content;
    isRemoteUpdate = false;
    filenameInput.value = filename;
    updateStats();
  }

  function applyRemoteEdit(content) {
    // Save cursor position relative to content
    const sel = editor.selectionStart;
    const sel2 = editor.selectionEnd;
    const oldLen = editor.value.length;
    const newLen = content.length;

    isRemoteUpdate = true;
    editor.value = content;
    isRemoteUpdate = false;

    // Adjust cursor
    const delta = newLen - oldLen;
    editor.setSelectionRange(
      Math.max(0, sel + (sel >= oldLen ? delta : 0)),
      Math.max(0, sel2 + (sel2 >= oldLen ? delta : 0))
    );

    setSyncStatus('connected');
    updateStats();
  }

  // --- Editor events ---

  editor.addEventListener('input', () => {
    if (isRemoteUpdate) return;
    send({ type: 'edit', content: editor.value });
    updateStats();
    updateFileStatus();
  });

  editor.addEventListener('keydown', (e) => {
    // Ctrl+S to save
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      doSave();
    }
    // Tab key -> insert 2 spaces
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.slice(0, start) + '  ' + editor.value.slice(end);
      editor.selectionStart = editor.selectionEnd = start + 2;
      editor.dispatchEvent(new Event('input'));
    }
  });

  editor.addEventListener('keyup', updateCursorPos);
  editor.addEventListener('click', updateCursorPos);

  // --- Save / New / Open ---

  saveBtn.addEventListener('click', doSave);

  function doSave() {
    const filename = filenameInput.value.trim() || 'untitled.txt';
    filenameInput.value = filename;
    send({ type: 'save', filename, content: editor.value });
    setFileStatus('Saving...', false);
  }

  newBtn.addEventListener('click', () => {
    if (editor.value && editor.value !== lastSavedContent) {
      if (!confirm('Start a new document? Unsaved changes will be lost.')) return;
    }
    send({ type: 'new' });
  });

  openBtn.addEventListener('click', async () => {
    fileList.innerHTML = '<li class="loading">Loading...</li>';
    openModal.classList.remove('hidden');
    try {
      const res = await fetch('/api/files');
      const data = await res.json();
      if (data.files.length === 0) {
        fileList.innerHTML = '<li class="empty">No saved files yet</li>';
      } else {
        fileList.innerHTML = data.files
          .map(f => `<li data-file="${encodeURIComponent(f)}">${escHtml(f)}</li>`)
          .join('');
        fileList.querySelectorAll('li[data-file]').forEach(li => {
          li.addEventListener('click', () => openFile(li.dataset.file));
        });
      }
    } catch {
      fileList.innerHTML = '<li class="empty">Could not load files</li>';
    }
  });

  async function openFile(encodedName) {
    openModal.classList.add('hidden');
    const res = await fetch(`/api/open?file=${encodedName}`);
    const data = await res.json();
    if (!data.success) showNotice('Failed to open file');
  }

  modalCancel.addEventListener('click', () => openModal.classList.add('hidden'));
  openModal.addEventListener('click', (e) => {
    if (e.target === openModal) openModal.classList.add('hidden');
  });

  // --- Name ---

  // Load saved name
  const savedName = localStorage.getItem('alfred-name');
  if (savedName) myNameInput.value = savedName;

  myNameInput.addEventListener('change', () => {
    const name = myNameInput.value.trim();
    if (name) {
      localStorage.setItem('alfred-name', name);
      send({ type: 'setName', name });
    }
  });

  // Send name after connection init
  function maybeSendName() {
    const name = myNameInput.value.trim();
    if (name) send({ type: 'setName', name });
  }

  const origOpen = ws => { };
  // Hook into first init to send name
  const _originalHandleMessage = handleMessage;

  // --- UI helpers ---

  function setSyncStatus(state) {
    syncStatus.className = `sync-dot ${state}`;
    syncStatus.title = { connected: 'Connected', disconnected: 'Disconnected — reconnecting...', syncing: 'Syncing...' }[state] || state;
  }

  function renderUsers(users) {
    userList.innerHTML = users
      .map(u => `<span class="user-badge ${u.id === myId ? 'me' : ''}">${escHtml(u.name)}</span>`)
      .join('');

    // Send name once we know our ID
    if (myId) maybeSendName();
  }

  function showNotice(text) {
    const el = document.createElement('div');
    el.className = 'notice';
    el.textContent = text;
    noticesEl.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  function updateStats() {
    const text = editor.value;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    wordCount.textContent = `${words} word${words !== 1 ? 's' : ''}`;
    charCount.textContent = `${text.length} char${text.length !== 1 ? 's' : ''}`;
  }

  function updateCursorPos() {
    const pos = editor.selectionStart;
    const before = editor.value.slice(0, pos);
    const lines = before.split('\n');
    const line = lines.length;
    const col = lines[lines.length - 1].length + 1;
    lineCount.textContent = `Line ${line}, Col ${col}`;
  }

  function updateFileStatus() {
    if (editor.value !== lastSavedContent) {
      setFileStatus('Unsaved changes', false);
    } else {
      fileStatus.textContent = '';
    }
  }

  function setFileStatus(text, saved) {
    fileStatus.textContent = text;
    fileStatus.style.color = saved ? 'var(--accent2)' : 'var(--text-muted)';
    if (saved) setTimeout(() => { fileStatus.textContent = ''; }, 3000);
  }

  function escHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // --- Init ---
  connect();
  updateStats();
  updateCursorPos();
})();
