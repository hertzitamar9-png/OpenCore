import * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { FolderOpen, Music2, Play, RefreshCw } from 'lucide-react';
import * as api from './api';
import { AcePhone, PhoneMusic } from './phone-music.js';
function AceMusicInstall() {
  const [status, setStatus] = useState<api.AceMusicStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = () => api.aceMusicRequest('status').then(value => {
      if (active) setStatus(value);
    }).catch(cause => { if (active) setError(String(cause)); });
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  async function act() {
    setBusy(true);
    setError('');
    try {
      if (status?.installed) {
        const result = await api.aceMusicRequest('open');
        if (!Reflect.get(globalThis, '__OPENCORE_MOBILE__') && result.url === 'http://127.0.0.1:23765') window.open(result.url, '_blank', 'noopener,noreferrer');
      } else {
        setStatus(await api.aceMusicRequest('install'));
      }
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  return <li><span>ACE Music V1 Flash</span>
    <button disabled={!status || busy || status.busy} onClick={() => void act()}>
      {status?.busy ? status.stage : status?.installed ? 'Open ACE Music' : status?.error ? 'Retry ACE Music installation' : 'Install ACE Music V1 Flash'}
    </button>
    {(error || status?.error) && <small role="alert">{error || status?.error}</small>}
  </li>;
}

export function MusicStudio({ runtimeActive, onNotice }: { runtimeActive: boolean; onNotice: (message: string) => void }) {
  const mobile = Reflect.get(globalThis, '__OPENCORE_MOBILE__') === true;
  const [aceInstalled, setAceInstalled] = useState(false);
  useEffect(() => {
    if (!mobile) return;
    let active = true;
    const refresh = () => api.aceMusicRequest('status').then(value => {
      if (active) setAceInstalled(value.installed);
    }).catch(() => {});
    void refresh();
    const timer = setInterval(refresh, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [mobile]);
  const [status, setStatus] = useState<api.MusicStudioStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [songModel, setSongModel] = useState('yue2');
  const [models,setModels]=useState<api.InstalledModel[]>([]);
  const upgrading = useRef(false);
  const upgradeAttempted = useRef(false);
  const startAttempted = useRef(false);
  useEffect(()=>{const refresh=async()=>{try {setModels((await api.modelLibrary()).models.filter(model => model.category === 'music' || model.id === 'yue2' || model.id === 'yue2-rs-ftw-4-6b'));}catch{}};void refresh();const timer=setInterval(()=>void refresh(),3000);return()=>clearInterval(timer);},[]);
  const refresh = async () => {
    if (upgrading.current) return;
    try {
      const value = await api.musicStudioStatus(); setStatus(value);
      if (value.running && value.integrationCurrent === false && !upgradeAttempted.current) {
        upgradeAttempted.current = true;
        await start();
      }
    }
    catch (cause) { setError(String(cause)); }
  };
  useEffect(() => { void refresh(); const timer = setInterval(() => void refresh(), 5000); return () => clearInterval(timer); }, []);
  async function start() {
    if (upgrading.current) return;
    upgrading.current = true;
    setBusy(true); setError('');
    try { setStatus(await api.startMusicStudio()); }
    catch (cause) { setError(String(cause)); }
    finally { setBusy(false); upgrading.current = false; }
  }
  useEffect(() => {
    if (status?.installed && !status.running && !runtimeActive && songModel !== 'ace-music' && !startAttempted.current) {
      startAttempted.current = true;
      void start();
    }
  }, [status?.installed, status?.running, runtimeActive, songModel]);
  const installedModels = models.filter(model => model.installed).map(({id, label}) => ({id, label}));
  if (aceInstalled) installedModels.push({id: 'ace-music', label: 'ACE Music V1 Flash'});
  const selectedSong = installedModels.find(model => model.id === songModel)?.id ?? installedModels[0]?.id ?? '';
  const embedded = status?.running && status.url === 'http://127.0.0.1:7860';
  return <section className={`music-studio${embedded ? ' music-studio-embedded' : ''}`} aria-label="Music Studio">
    <div className="audio-toolbar">
      <label>Song model <select aria-label="Song model" value={selectedSong} disabled={!selectedSong} onChange={event => setSongModel(event.target.value)}>
        {!selectedSong && <option value="">No installed song models</option>}
        {installedModels.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
      </select></label>
      <details><summary>Install models</summary><ul>
        {models.filter(model => !model.installed && model.installable !== false).map(model => <li key={model.id}>
          <span>{model.label}</span>
          <button disabled={busy || runtimeActive} onClick={() => {
            setBusy(true);
            void api.installModel(model.id).catch(cause => setError(String(cause))).finally(() => setBusy(false));
          }}>{model.externalManaged ? 'Use existing weights' : 'Install ' + model.label}</button>
        </li>)}
        <AceMusicInstall />
      </ul></details>
    </div>
    {!embedded && <header><div><h1><Music2 size={24} /> Music Studio</h1><p>Songs, editable scores, and generation controls.</p></div><div>
      <button onClick={() => void refresh()} aria-label="Refresh Music Studio"><RefreshCw size={16} /></button>
      {status?.installed && !mobile && <button onClick={() => void api.openLocalPath(status.folder).catch(cause => onNotice(String(cause)))}><FolderOpen size={16} /> Open folder</button>}
    </div></header>}
    {runtimeActive && <p className="model-library-note">Studio jobs switch models automatically after chat finishes. Stop the chat model before generating through the advanced YuE2 interface.</p>}
    {(error || status?.error) && <p role="alert">{error || status?.error}</p>}
    {status?.running && status.integrationCurrent === false && <button disabled={busy} onClick={()=>void start()}>{busy?'Updating Music Studio controls…':'Update Music Studio controls'}</button>}
    {mobile && selectedSong === 'ace-music'
      ? <AcePhone R={React} i={jsxRuntime} request={api.musicStudioRequest} />
      : mobile && embedded
      ? <PhoneMusic R={React} i={jsxRuntime} request={api.musicStudioRequest} model={selectedSong} />
      : embedded
      ? <iframe key={status.integrationCurrent === false ? 'legacy' : 'current'} title="Music Studio" src={status.url! + (selectedSong === "yue2-rs-ftw-4-6b" ? "?model=yue2-rs-ftw-4-6b" : "")} sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" allowFullScreen />
      : <div className="music-studio-start"><Music2 size={42} /><h2>Music workspace</h2><p>{!status ? 'Checking the YuE2 installation…' : status.installed ? 'Open the full YuE2 interface, including generation history and advanced controls.' : 'Install the YuE2 runtime locally to use this workspace.'}</p>
        <button disabled={busy || !status?.installed} onClick={() => void start()}><Play size={17} />{busy ? 'Starting Music Studio…' : 'Retry Music Studio'}</button>
      </div>}
  </section>;
}
