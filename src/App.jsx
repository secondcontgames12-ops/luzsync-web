import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EspBleManager } from './ble/espManager.js';

const STORAGE_USERS_KEY = 'luzsync_users_v1';
const STORAGE_SESSION_KEY = 'luzsync_session_v1';
const STORAGE_PROJECTS_KEY = 'luzsync_projects_v1';

const ESP_SLOTS = Array.from({ length: 10 }, (_, i) => i + 1);

const LED_TYPES = [
  'WS2812 / Endereçável',
  'LED Simples (GPIO)',
  'RGB Analógico',
  'Barra / Matriz',
];

const MODES = [
  { id: 'solid', label: 'Luz contínua' },
  { id: 'blink', label: 'Piscar' },
  { id: 'pulse', label: 'Pulsar' },
  { id: 'sequential', label: 'Ligar 1 LED por vez' },
];

function createDefaultProject(ownerEmail) {
  return {
    id: `proj_${Date.now()}`,
    ownerEmail,
    name: 'Novo Projeto de Luz',
    trackName: 'Nenhuma música selecionada',
    ledType: LED_TYPES[0],
    ledCount: 16,
    assignedSlots: [1],
    controls: {
      mode: 'solid',
      color: '#38bdf8',
      brightness: 80,
      onDurationMs: 400,
      speed: 50,
      stepIndex: 0,
    },
    markers: [
      { id: 'm1', timeSec: 0, label: 'Início', mode: 'solid', color: '#38bdf8', brightness: 80 },
    ],
    updatedAt: new Date().toISOString(),
  };
}

export default function App() {
  const bleRef = useRef(null);
  if (!bleRef.current) bleRef.current = new EspBleManager();

  const audioRef = useRef(null);

  const [users, setUsers] = useState(() => JSON.parse(localStorage.getItem(STORAGE_USERS_KEY) || '[]'));
  const [sessionEmail, setSessionEmail] = useState(() => localStorage.getItem(STORAGE_SESSION_KEY) || '');
  const [projects, setProjects] = useState(() => JSON.parse(localStorage.getItem(STORAGE_PROJECTS_KEY) || '[]'));

  // Auth form
  const [authMode, setAuthMode] = useState('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');

  // Navegação: 'library' | 'editor'
  const [view, setView] = useState('library');
  const [activeProjectId, setActiveProjectId] = useState(null);

  // Player
  const [audioUrl, setAudioUrl] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // BLE status
  const [connectedSlots, setConnectedSlots] = useState({});
  const [bleStatus, setBleStatus] = useState('Pronto para conectar via BLE');

  // Marcação em edição
  const [markerTime, setMarkerTime] = useState(0);
  const [markerLabel, setMarkerLabel] = useState('Batida');

  useEffect(() => {
    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(users));
  }, [users]);

  useEffect(() => {
    localStorage.setItem(STORAGE_SESSION_KEY, sessionEmail);
  }, [sessionEmail]);

  useEffect(() => {
    localStorage.setItem(STORAGE_PROJECTS_KEY, JSON.stringify(projects));
  }, [projects]);

  const currentUser = useMemo(
    () => users.find((u) => u.email === sessionEmail) || null,
    [users, sessionEmail]
  );

  const userProjects = useMemo(
    () => projects.filter((p) => p.ownerEmail === sessionEmail),
    [projects, sessionEmail]
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError('');
    const email = authEmail.trim().toLowerCase();
    if (!email || !authPassword) {
      setAuthError('Preencha e-mail e senha.');
      return;
    }

    if (authMode === 'register') {
      if (users.some((u) => u.email === email)) {
        setAuthError('Já existe uma conta com esse e-mail.');
        return;
      }
      const newUser = { name: authName.trim() || 'Criador', email, password: authPassword };
      setUsers((prev) => [...prev, newUser]);
      setSessionEmail(email);
    } else {
      const found = users.find((u) => u.email === email && u.password === authPassword);
      if (!found) {
        setAuthError('E-mail ou senha inválidos.');
        return;
      }
      setSessionEmail(email);
    }
    setAuthPassword('');
  }

  function handleLogout() {
    setSessionEmail('');
    setView('library');
    setActiveProjectId(null);
  }

  function createAndOpenProject() {
    const proj = createDefaultProject(sessionEmail);
    setProjects((prev) => [proj, ...prev]);
    setActiveProjectId(proj.id);
    setView('editor');
  }

  function updateActiveProject(updater) {
    if (!activeProjectId) return;
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== activeProjectId) return p;
        const next = typeof updater === 'function' ? updater(p) : { ...p, ...updater };
        return { ...next, updatedAt: new Date().toISOString() };
      })
    );
  }

  async function sendCommand(overrideControls = null, preferFast = false) {
    if (!activeProject) return;
    const payload = {
      type: 'cmd',
      ledType: activeProject.ledType,
      ledCount: activeProject.ledCount,
      ...(overrideControls || activeProject.controls),
    };
    await bleRef.current.broadcast(activeProject.assignedSlots, payload, preferFast);
  }

  async function handleConnectSlot(slotId) {
    try {
      setBleStatus(`Conectando ESP32 #${slotId}...`);
      const info = await bleRef.current.connectSlot(slotId);
      setConnectedSlots((prev) => ({ ...prev, [slotId]: info.name }));
      setBleStatus(`ESP32 #${slotId} conectado (${info.name})`);
    } catch (err) {
      setBleStatus(`Erro no slot #${slotId}: ${err.message}`);
    }
  }

  function handleDisconnectSlot(slotId) {
    bleRef.current.disconnectSlot(slotId);
    setConnectedSlots((prev) => {
      const copy = { ...prev };
      delete copy[slotId];
      return copy;
    });
    setBleStatus(`ESP32 #${slotId} desconectado`);
  }

  function toggleSlotAssignment(slotId) {
    updateActiveProject((p) => {
      const exists = p.assignedSlots.includes(slotId);
      const assignedSlots = exists
        ? p.assignedSlots.filter((id) => id !== slotId)
        : [...p.assignedSlots, slotId];
      return { ...p, assignedSlots };
    });
  }

  function handleAudioUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    const url = URL.createObjectURL(file);
    setAudioUrl(url);
    setIsPlaying(false);
    setCurrentTime(0);
    updateActiveProject({ trackName: file.name });
  }

  function togglePlayPause() {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (el.paused) {
      el.play();
      setIsPlaying(true);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }

  function handleSeek(e) {
    const val = Number(e.target.value);
    setCurrentTime(val);
    if (audioRef.current) audioRef.current.currentTime = val;
  }

  function addMarker() {
    if (!activeProject) return;
    const c = activeProject.controls;
    const newMarker = {
      id: `m_${Date.now()}`,
      timeSec: Number(currentTime.toFixed(1)) || Number(markerTime) || 0,
      label: markerLabel.trim() || `Marcação ${activeProject.markers.length + 1}`,
      mode: c.mode,
      color: c.color,
      brightness: c.brightness,
    };
    updateActiveProject((p) => ({
      ...p,
      markers: [...p.markers, newMarker].sort((a, b) => a.timeSec - b.timeSec),
    }));
  }

  function updateMarker(markerId, patch) {
    updateActiveProject((p) => ({
      ...p,
      markers: p.markers
        .map((m) => (m.id === markerId ? { ...m, ...patch } : m))
        .sort((a, b) => a.timeSec - b.timeSec),
    }));
  }

  function removeMarker(markerId) {
    updateActiveProject((p) => ({
      ...p,
      markers: p.markers.filter((m) => m.id !== markerId),
    }));
  }

  if (!currentUser) {
    return (
      <div className="container auth-box">
        <h1>LuzSync Studio</h1>
        <p className="muted">Acesse sua conta ou cadastre um perfil para salvar seus projetos.</p>

        <div className="row gap">
          <button className={authMode === 'login' ? 'btn active' : 'btn'} onClick={() => setAuthMode('login')}>
            Entrar
          </button>
          <button className={authMode === 'register' ? 'btn active' : 'btn'} onClick={() => setAuthMode('register')}>
            Criar conta
          </button>
        </div>

        <form onSubmit={handleAuthSubmit} className="stack">
          {authMode === 'register' && (
            <label>
              Nome / Apelido
              <input value={authName} onChange={(e) => setAuthName(e.target.value)} placeholder="Ex.: Luan" />
            </label>
          )}
          <label>
            E-mail
            <input type="email" value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} required />
          </label>
          <label>
            Senha
            <input type="password" value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} required />
          </label>
          {authError && <p className="error">{authError}</p>}
          <button type="submit" className="btn primary">
            {authMode === 'login' ? 'Entrar' : 'Salvar perfil e entrar'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="container">
      <header className="topbar">
        <div>
          <strong>LuzSync Studio</strong>
          <span className="muted"> — Olá, {currentUser.name}</span>
        </div>
        <div className="row gap">
          <button className={view === 'library' ? 'btn active' : 'btn'} onClick={() => setView('library')}>
            Biblioteca
          </button>
          <button className="btn primary" onClick={createAndOpenProject}>
            + Criar projeto
          </button>
          <button className="btn" onClick={handleLogout}>
            Sair
          </button>
        </div>
      </header>

      {view === 'library' && (
        <section className="stack">
          <h2>Biblioteca de Projetos</h2>
          {userProjects.length === 0 ? (
            <p className="muted">Nenhum projeto salvo ainda. Clique em <strong>+ Criar projeto</strong>.</p>
          ) : (
            <div className="grid">
              {userProjects.map((proj) => (
                <article
                  key={proj.id}
                  className="card clickable"
                  onClick={() => {
                    setActiveProjectId(proj.id);
                    setView('editor');
                  }}
                >
                  <h3>{proj.name}</h3>
                  <p className="muted">Música: {proj.trackName}</p>
                  <p className="muted">LED: {proj.ledType} • {proj.markers.length} marcações</p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {view === 'editor' && activeProject && (
        <section className="stack">
          <div className="row between wrap gap">
            <input
              className="title-input"
              value={activeProject.name}
              onChange={(e) => updateActiveProject({ name: e.target.value })}
            />
            <span className="muted">{bleStatus}</span>
          </div>

          {/* Música + Barra */}
          <div className="card stack">
            <h3>1. Música e Player</h3>
            <input type="file" accept="audio/*" onChange={handleAudioUpload} />
            <span className="muted">Arquivo atual: {activeProject.trackName}</span>
            <audio
              ref={audioRef}
              src={audioUrl}
              onTimeUpdate={(e) => setCurrentTime(e.target.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.target.duration || 0)}
              onEnded={() => setIsPlaying(false)}
            />
            <div className="row gap">
              <button className="btn primary" onClick={togglePlayPause} disabled={!audioUrl}>
                {isPlaying ? 'Pausar' : 'Play'}
              </button>
              <input
                type="range"
                min={0}
                max={duration || 100}
                step={0.1}
                value={currentTime}
                onChange={handleSeek}
                className="grow"
              />
              <span>{currentTime.toFixed(1)}s / {(duration || 0).toFixed(1)}s</span>
            </div>
          </div>

          {/* Até 10 ESP32 */}
          <div className="card stack">
            <h3>2. Conexão BLE (até 10 ESP32)</h3>
            <div className="esp-grid">
              {ESP_SLOTS.map((slotId) => {
                const isConnected = Boolean(connectedSlots[slotId]);
                const isAssigned = activeProject.assignedSlots.includes(slotId);
                return (
                  <div key={slotId} className="esp-slot">
                    <strong>ESP #{slotId}</strong>
                    <small className="muted">{isConnected ? connectedSlots[slotId] : 'Desconectado'}</small>
                    <div className="row gap">
                      {!isConnected ? (
                        <button className="btn small" onClick={() => handleConnectSlot(slotId)}>Conectar</button>
                      ) : (
                        <button className="btn small" onClick={() => handleDisconnectSlot(slotId)}>Desconectar</button>
                      )}
                      <button
                        className={isAssigned ? 'btn small active' : 'btn small'}
                        onClick={() => toggleSlotAssignment(slotId)}
                      >
                        {isAssigned ? 'No projeto' : 'Ignorar'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tipo de LED + Funções */}
          <div className="card stack">
            <h3>3. Tipo de LED e Controles</h3>
            <div className="row wrap gap">
              <label>
                Tipo de LED
                <select
                  value={activeProject.ledType}
                  onChange={(e) => updateActiveProject({ ledType: e.target.value })}
                >
                  {LED_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label>
                Qtd. LEDs
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={activeProject.ledCount}
                  onChange={(e) => updateActiveProject({ ledCount: Number(e.target.value) || 1 })}
                />
              </label>
            </div>

            <div className="row wrap gap">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  className={activeProject.controls.mode === m.id ? 'btn active' : 'btn'}
                  onClick={() => {
                    const next = { ...activeProject.controls, mode: m.id };
                    updateActiveProject({ controls: next });
                    sendCommand(next);
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="row wrap gap">
              <label>
                Cor
                <input
                  type="color"
                  value={activeProject.controls.color}
                  onChange={(e) => {
                    const next = { ...activeProject.controls, color: e.target.value };
                    updateActiveProject({ controls: next });
                    sendCommand(next);
                  }}
                />
              </label>

              <div className="row gap">
                <button
                  className="btn"
                  onClick={() => {
                    const next = { ...activeProject.controls, brightness: Math.max(0, activeProject.controls.brightness - 10) };
                    updateActiveProject({ controls: next });
                    sendCommand(next);
                  }}
                >
                  - Brilho
                </button>
                <span>{activeProject.controls.brightness}%</span>
                <button
                  className="btn"
                  onClick={() => {
                    const next = { ...activeProject.controls, brightness: Math.min(100, activeProject.controls.brightness + 10) };
                    updateActiveProject({ controls: next });
                    sendCommand(next);
                  }}
                >
                  + Brilho
                </button>
              </div>

              <label>
                Tempo aceso (ms)
                <input
                  type="number"
                  min={50}
                  max={10000}
                  step={50}
                  value={activeProject.controls.onDurationMs}
                  onChange={(e) => updateActiveProject((p) => ({
                    ...p,
                    controls: { ...p.controls, onDurationMs: Number(e.target.value) || 100 },
                  }))}
                />
              </label>

              <label>
                Velocidade ({activeProject.controls.speed})
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={activeProject.controls.speed}
                  onChange={(e) => {
                    const next = { ...activeProject.controls, speed: Number(e.target.value) };
                    updateActiveProject({ controls: next });
                    sendCommand(next, true);
                  }}
                />
              </label>

              <button
                className="btn"
                onClick={() => {
                  const nextStep = (activeProject.controls.stepIndex + 1) % Math.max(1, activeProject.ledCount);
                  const next = { ...activeProject.controls, mode: 'sequential', stepIndex: nextStep };
                  updateActiveProject({ controls: next });
                  sendCommand(next);
                }}
              >
                Próximo LED (1 por vez)
              </button>
            </div>
          </div>

          {/* Marcações editáveis */}
          <div className="card stack">
            <h3>4. Marcações da Música</h3>
            <div className="row wrap gap">
              <input
                placeholder="Nome da marcação"
                value={markerLabel}
                onChange={(e) => setMarkerLabel(e.target.value)}
              />
              <input
                type="number"
                step="0.1"
                value={markerTime}
                onChange={(e) => setMarkerTime(e.target.value)}
                placeholder="Tempo (s)"
              />
              <button className="btn primary" onClick={addMarker}>
                Adicionar no tempo atual ({currentTime.toFixed(1)}s)
              </button>
            </div>

            <div className="stack">
              {activeProject.markers.map((m) => (
                <div key={m.id} className="marker-row">
                  <input
                    type="number"
                    step="0.1"
                    value={m.timeSec}
                    onChange={(e) => updateMarker(m.id, { timeSec: Number(e.target.value) || 0 })}
                  />
                  <input
                    value={m.label}
                    onChange={(e) => updateMarker(m.id, { label: e.target.value })}
                  />
                  <select
                    value={m.mode}
                    onChange={(e) => updateMarker(m.id, { mode: e.target.value })}
                  >
                    {MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
                  </select>
                  <input
                    type="color"
                    value={m.color}
                    onChange={(e) => updateMarker(m.id, { color: e.target.value })}
                  />
                  <button
                    className="btn small"
                    onClick={() => {
                      if (audioRef.current) audioRef.current.currentTime = m.timeSec;
                      const next = { ...activeProject.controls, mode: m.mode, color: m.color, brightness: m.brightness };
                      updateActiveProject({ controls: next });
                      sendCommand(next);
                    }}
                  >
                    Ir e disparar
                  </button>
                  <button className="btn small" onClick={() => removeMarker(m.id)}>Excluir</button>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
