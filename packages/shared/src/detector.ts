import type { DetectorState } from './api';

export type DetectorTone = 'ok' | 'warn' | 'bad' | 'idle';

export const DETECTOR_LABEL: Record<DetectorState, { label: string; tone: DetectorTone }> = {
  running: { label: 'Lendo a placa', tone: 'ok' },
  starting: { label: 'Iniciando', tone: 'idle' },
  stopped: { label: 'Parado', tone: 'idle' },
  paused: { label: 'Pausado', tone: 'warn' },
  no_game: { label: 'Sem jogo ativo', tone: 'warn' },
  invalid_source: { label: 'Fonte inválida', tone: 'bad' },
  obs_disconnected: { label: 'OBS desconectado', tone: 'bad' },
  no_frames: { label: 'Sem imagem da placa', tone: 'warn' },
  crashed: { label: 'Caiu, reiniciando', tone: 'bad' },
  not_installed: { label: 'Não instalado', tone: 'bad' },
};

export const TONE_COLOR: Record<DetectorTone, string> = {
  ok: '#33D18A',
  warn: '#F2B705',
  bad: '#FF5468',
  idle: '#9AA4B2',
};
