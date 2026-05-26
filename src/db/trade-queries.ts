/** Shared SQL for trades list with realized PnL (pnl_history or computed from exit_price). */
export const TRADE_PNL_JOIN = `
    LEFT JOIN (
        SELECT ph.trade_id, ph.realized_pnl, ph.unrealized_pnl, ph.timestamp AS pnl_timestamp
        FROM pnl_history ph
        JOIN (
            SELECT trade_id, MAX(rowid) AS max_rowid
            FROM pnl_history
            GROUP BY trade_id
        ) latest
            ON latest.max_rowid = ph.rowid
    ) p ON p.trade_id = t.id
`;

export const TRADE_REALIZED_PNL_EXPR = `
    COALESCE(
        p.realized_pnl,
        CASE
            WHEN t.status IN ('CLOSED', 'WIN', 'LOSS', 'DRAW') AND t.exit_price IS NOT NULL
            THEN (t.exit_price - t.price) * t.size
            ELSE NULL
        END
    )
`;

export const TRADE_SELECT_WITH_PNL = `
    SELECT t.*, ${TRADE_REALIZED_PNL_EXPR} AS realized_pnl
    FROM trades t
    ${TRADE_PNL_JOIN}
`;
