import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../utils/logger';

const WHISPER_BINARY = process.env.WHISPER_BINARY_PATH ?? '/opt/whisper.cpp/main';
const WHISPER_MODEL = process.env.WHISPER_MODEL_PATH ?? '/opt/whisper.cpp/models/ggml-small.bin';
const TIMEOUT_MS = 60_000;
const MAX_DURATION_SECONDS = 300; // 5 minutes

interface TranscriptionResult {
  success: boolean;
  text: string;
  error?: string;
}

function runCommand(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        reject(error);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

async function convertOggToWav(oggPath: string, wavPath: string): Promise<void> {
  await runCommand('ffmpeg', [
    '-i', oggPath,
    '-ar', '16000',
    '-ac', '1',
    '-c:a', 'pcm_s16le',
    '-y',
    wavPath,
  ], TIMEOUT_MS);
}

async function getAudioDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await runCommand('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], 10_000);
    return parseFloat(stdout.trim()) || 0;
  } catch {
    return 0;
  }
}

async function runWhisper(wavPath: string): Promise<string> {
  const { stdout } = await runCommand(WHISPER_BINARY, [
    '-m', WHISPER_MODEL,
    '-l', 'es',
    '-nt',
    '-f', wavPath,
  ], TIMEOUT_MS);

  return stdout.trim();
}

function cleanupFiles(...files: string[]): void {
  for (const file of files) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch (err) {
      logger.warn(`Failed to cleanup temp file: ${file}`, { error: (err as Error).message });
    }
  }
}

export async function transcribeVoiceNote(
  oggBuffer: Buffer,
  messageId: number
): Promise<TranscriptionResult> {
  const tmpDir = '/tmp';
  const oggPath = path.join(tmpDir, `voice_${messageId}.ogg`);
  const wavPath = path.join(tmpDir, `voice_${messageId}.wav`);

  try {
    // Write the downloaded buffer to disk
    fs.writeFileSync(oggPath, oggBuffer);

    // Check audio duration
    const duration = await getAudioDuration(oggPath);
    if (duration > 0 && duration < 1) {
      return {
        success: false,
        text: '',
        error: 'Audio demasiado corto',
      };
    }
    if (duration > MAX_DURATION_SECONDS) {
      return {
        success: false,
        text: '',
        error: `Audio demasiado largo (${Math.round(duration)}s). El limite es ${MAX_DURATION_SECONDS / 60} minutos.`,
      };
    }

    // Convert OGG to WAV
    await convertOggToWav(oggPath, wavPath);

    // Run whisper
    const text = await runWhisper(wavPath);

    if (!text || text.length < 2) {
      return {
        success: false,
        text: '',
        error: 'La transcripcion esta vacia',
      };
    }

    logger.info('Voice note transcribed', { messageId, textLength: text.length });
    return { success: true, text };
  } catch (err) {
    const error = err as Error;
    logger.error('Transcription failed', {
      messageId,
      error: error.message,
    });
    return {
      success: false,
      text: '',
      error: error.message,
    };
  } finally {
    cleanupFiles(oggPath, wavPath);
  }
}
