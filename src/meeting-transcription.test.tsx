import * as React from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// @ts-expect-error audio-studio.js is plain JavaScript without type declarations
import { createAudioStudio } from './audio-studio.js';

const real = 'a'.repeat(48), stale = 'b'.repeat(48);
let jobs: Record<string, Record<string, unknown>>, running: string | null;

function mount() {
  const request = vi.fn(async (route: string, body?: { id?: string }) => {
    if (route === '/meetings/options') return { models: [{ id: 'nf4', label: 'VibeVoice-ASR 4-bit NF4' }] };
    if (route === '/meetings/active') return { id: running };
    if (route === '/meetings/status') return jobs[body!.id!];
    throw Error('unexpected ' + route);
  });
  const Studio = createAudioStudio(React, { request }) as unknown as { MeetingTranscription: React.FC };
  render(<Studio.MeetingTranscription />);
  return request;
}

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('switches from a stopped duplicate to the transcription that kept running after a restart', async () => {
  localStorage.setItem('meeting-transcript-job', stale);
  jobs = { [stale]: { phase: 'failed', error: 'VibeVoice could not finish on the PC.' }, [real]: { phase: 'transcribing', part: 16, total: 25 } };
  running = real;
  mount();
  for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(screen.getByText(/16/)).toBeInTheDocument();
  expect(screen.queryByText('VibeVoice could not finish on the PC.')).not.toBeInTheDocument();
  expect(localStorage.getItem('meeting-transcript-job')).toBe(real);

  jobs[real] = { phase: 'complete', text: 'done text', total: 25 };
  running = null;
  await act(async () => { await vi.advanceTimersByTimeAsync(2600); });
  expect((screen.getByLabelText('Meeting transcript') as HTMLTextAreaElement).value).toBe('done text');
});

it('shows the error when the run really stopped and nothing else is running', async () => {
  localStorage.setItem('meeting-transcript-job', stale);
  jobs = { [stale]: { phase: 'failed', error: 'VibeVoice stopped before the meeting finished.' } };
  running = null;
  mount();
  for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(screen.getByText('VibeVoice stopped before the meeting finished.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry saved upload' })).toBeInTheDocument();
});
