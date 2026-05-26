import { Router } from 'express';
import type { Request, Response } from 'express';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { clearDashboardDataByMode, previewClearData } from '../../services/data-cleanup';
import type { AccountMode } from '../../db/types';
import { envFilePath } from '../../config/env';

const router = Router();
const ENV_PATH = envFilePath;

/** Parse .env file into key/value object */
function readEnv(): Record<string, string> {
    if (!existsSync(ENV_PATH)) return {};
    const lines = readFileSync(ENV_PATH, 'utf-8').split('\n');
    const result: Record<string, string> = {};
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const idx = trimmed.indexOf('=');
        if (idx < 0) continue;
        const key = trimmed.substring(0, idx).trim();
        const val = trimmed.substring(idx + 1).trim().replace(/^["']|["']$/g, '');
        result[key] = val;
    }
    return result;
}

/** Write key/value object back to .env, preserving comments */
function writeEnv(updates: Record<string, string>): void {
    let lines: string[] = [];
    if (existsSync(ENV_PATH)) {
        lines = readFileSync(ENV_PATH, 'utf-8').split('\n');
    }

    const touched = new Set<string>();
    const updated = lines.map(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return line;
        const idx = trimmed.indexOf('=');
        if (idx < 0) return line;
        const key = trimmed.substring(0, idx).trim();
        if (key in updates) {
            touched.add(key);
            return `${key}=${updates[key]}`;
        }
        return line;
    });

    for (const [key, val] of Object.entries(updates)) {
        if (!touched.has(key)) {
            updated.push(`${key}=${val}`);
        }
    }

    writeFileSync(ENV_PATH, updated.join('\n'), 'utf-8');
}

const EXPOSED_KEYS = [
    'DRY_RUN',
    'RISK_MANAGER_ENABLED',
    'POLL_INTERVAL_MS',
    'WALLET_FETCH_DELAY_MS',
    'BUY_THRESHOLD',
    'SELL_PRICE',
    'PROFIT_SELL_THRESHOLD',
    'BUY_SLIPPAGE_BPS',
    'SELL_SLIPPAGE_BPS',
    'PENDING_BUY_TIME_THRESHOLD_SECONDS',
    'ORDER_SIZE_IN_TOKENS',
    'ORDER_SIZE_IN_USDC',
    'TICK_SIZE',
    'NEG_RISK',
];

router.get('/', (_req: Request, res: Response) => {
    try {
        const env = readEnv();
        const settings: Record<string, string> = {};
        for (const key of EXPOSED_KEYS) {
            settings[key] = env[key] ?? '';
        }
        res.json({ settings, env_path: ENV_PATH });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

router.get('/clear-database/preview', (req: Request, res: Response) => {
    try {
        const mode = req.query.mode as string;
        if (mode !== 'paper' && mode !== 'real') {
            res.status(400).json({ error: 'mode must be paper or real' });
            return;
        }
        res.json(previewClearData(mode as AccountMode));
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

router.post('/clear-database', (req: Request, res: Response) => {
    try {
        const { mode, confirm } = req.body as { mode?: string; confirm?: string };
        if (mode !== 'paper' && mode !== 'real') {
            res.status(400).json({ error: 'mode must be paper or real' });
            return;
        }
        const expectedConfirm = mode === 'paper' ? 'CLEAR PAPER' : 'CLEAR LIVE';
        if (confirm !== expectedConfirm) {
            res.status(400).json({
                error: `Type exactly "${expectedConfirm}" to confirm`,
                expected_confirm: expectedConfirm,
            });
            return;
        }
        const result = clearDashboardDataByMode(mode as AccountMode);
        res.json({ success: true, ...result });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

router.post('/', (req: Request, res: Response) => {
    try {
        const body = req.body as Record<string, string>;
        const allowed: Record<string, string> = {};
        for (const key of EXPOSED_KEYS) {
            if (key in body && typeof body[key] === 'string') {
                allowed[key] = body[key]!;
            }
        }
        writeEnv(allowed);
        // Reload process.env so running instance picks up new values (best-effort)
        for (const [k, v] of Object.entries(allowed)) {
            process.env[k] = v;
        }
        res.json({ success: true, updated: Object.keys(allowed) });
    } catch (e) {
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
});

export default router;
