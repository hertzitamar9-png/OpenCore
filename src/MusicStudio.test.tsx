import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MusicStudio } from './MusicStudio';
import * as api from './api';
vi.mock('./api', async (original) => ({ ...await original<typeof api>(), musicStudioStatus: vi.fn(), startMusicStudio: vi.fn(), openLocalPath: vi.fn(), modelLibrary: vi.fn().mockResolvedValue({models:[]}), listStudioJobs: vi.fn().mockResolvedValue([]), studioRuntime:vi.fn().mockResolvedValue(null), aceMusicRequest: vi.fn().mockResolvedValue({installed:false,busy:false,stage:'',error:null}) }));
const status = { installed: true, running: false, owned: false, url: null, folder: 'C:\\Users\\hertz\\YuE', modelLoaded: false, error: null };
beforeEach(() => { vi.clearAllMocks(); vi.mocked(api.musicStudioStatus).mockResolvedValue(status); });
it('refreshes a legacy running host through the packaged controls before reusing it', async()=>{
  vi.mocked(api.musicStudioStatus).mockResolvedValue({...status,running:true,url:'http://127.0.0.1:7860',integrationCurrent:false});
  vi.mocked(api.startMusicStudio).mockResolvedValue({...status,running:true,url:'http://127.0.0.1:7860',integrationCurrent:true});
  render(<MusicStudio runtimeActive={false} onNotice={vi.fn()}/>);
  await waitFor(()=>expect(api.startMusicStudio).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Update Music Studio controls'})).not.toBeInTheDocument());
  expect(screen.getByTitle('Music Studio')).toBeInTheDocument();
});
it('opens the installed music interface by itself, once', async () => {
  vi.mocked(api.startMusicStudio).mockResolvedValue({ ...status, running: true, owned: true, url: 'http://127.0.0.1:7860' });
  render(<MusicStudio runtimeActive={false} onNotice={vi.fn()} />);
  const frame = await screen.findByTitle('Music Studio');
  expect(api.startMusicStudio).toHaveBeenCalledTimes(1);
  expect(frame).toHaveAttribute('src', 'http://127.0.0.1:7860');
  expect(screen.queryByRole('region', { name: 'Generation jobs' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Music Studio' })).not.toBeInTheDocument();
  expect(frame).toHaveAttribute('allowfullscreen');
});
it('uses the existing YuE2 workspace without adding another generation history', async () => {
  vi.mocked(api.musicStudioStatus).mockResolvedValue({ ...status, running: true, url: 'http://127.0.0.1:7860', integrationCurrent: true });
  render(<MusicStudio runtimeActive={false} onNotice={vi.fn()} />);
  await screen.findByTitle('Music Studio');
  expect(screen.queryByRole('region', { name: 'Generation jobs' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Refresh Music Studio' })).not.toBeInTheDocument();
});
it('does not embed an unrelated URL returned by the backend', async () => {
  vi.mocked(api.musicStudioStatus).mockResolvedValue({ ...status, running: true, url: 'https://other.example' });
  render(<MusicStudio runtimeActive={true} onNotice={vi.fn()} />);
  await screen.findByRole('button', { name: 'Retry Music Studio' });
  expect(api.startMusicStudio).not.toHaveBeenCalled();
  expect(screen.queryByTitle('Music Studio')).not.toBeInTheDocument();
  expect(screen.getByText(/Studio jobs switch models automatically after chat finishes/)).toBeInTheDocument();
});
it('keeps a startup failure visible after a healthy status refresh', async () => {
  vi.mocked(api.startMusicStudio).mockRejectedValue(new Error('Python failed to start'));
  render(<MusicStudio runtimeActive={false} onNotice={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Python failed to start');
  fireEvent.click(screen.getByRole('button',{name:'Refresh Music Studio'}));
  await waitFor(() => expect(api.musicStudioStatus).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('alert')).toHaveTextContent('Python failed to start');
});
