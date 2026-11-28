"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CloseIcon } from "@/app/components/Icons";
import type { GameScoreScope, GameScoresLeaderboardResponse } from "@/app/types/interfaces";
import { TetrisEngine } from "./tetrisEngine";
import {
  computeTetrisLayout,
  renderTetris,
  syncCanvasBackingStore,
  type TetrisLayout,
} from "./tetrisRender";
import {
  clearLegacyLocalTetrisScores,
  fetchTetrisLeaderboard,
  submitTetrisScore,
} from "./tetrisScores";
import {
  addTetrisPlayTime,
  formatTetrisPlayRemaining,
  getTetrisPlayedMsToday,
  isTetrisDailyLimitReached,
  TETRIS_DAILY_LIMIT_MS,
} from "./tetrisPlayTime";
import TetrisBackdrop from "./TetrisBackdrop";

type MenuScreen = "title" | "playing" | "paused" | "gameover" | "highscores" | "controls";

type TetrisGameProps = {
  onExit: () => void;
};

type GameOverInfo = {
  score: number;
  level: number;
  lines: number;
  runRank: number | null;
  personalBest: number | null;
  personalBestRank: number | null;
};

function gameOverInfoFromEngine(
  engine: TetrisEngine,
  ranks?: {
    runRank: number | null;
    personalBest: number | null;
    personalBestRank: number | null;
  },
): GameOverInfo {
  return {
    score: engine.score,
    level: engine.level,
    lines: engine.lines,
    runRank: ranks?.runRank ?? null,
    personalBest: ranks?.personalBest ?? null,
    personalBestRank: ranks?.personalBestRank ?? null,
  };
}

export default function TetrisGame({ onExit }: TetrisGameProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<TetrisEngine | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const softDropTouchRef = useRef(false);
  /** After a piece locks while soft-dropping, ignore hold until release. */
  const softDropNeedsReleaseRef = useRef(false);
  const touchLeftRef = useRef(false);
  const touchRightRef = useRef(false);
  const runRecordedRef = useRef(false);
  const lastTsRef = useRef<number | null>(null);
  const rafRef = useRef(0);
  const dasRef = useRef<{ key: string | null; charged: boolean; acc: number }>({
    key: null,
    charged: false,
    acc: 0,
  });
  const screenRef = useRef<MenuScreen>("title");
  const [screen, setScreen] = useState<MenuScreen>("title");
  const [leaderboard, setLeaderboard] = useState<GameScoresLeaderboardResponse | null>(null);
  const [leaderboardScope, setLeaderboardScope] = useState<GameScoreScope>("all");
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [gameOverInfo, setGameOverInfo] = useState<GameOverInfo | null>(null);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [playLayout, setPlayLayout] = useState<TetrisLayout | null>(null);
  const playLayoutRef = useRef<TetrisLayout | null>(null);
  const touchControlsRef = useRef<HTMLDivElement | null>(null);
  const [dailyLimitReached, setDailyLimitReached] = useState(false);
  const [playRemainingLabel, setPlayRemainingLabel] = useState(() =>
    typeof window === "undefined" ? "30 min" : formatTetrisPlayRemaining(),
  );
  /** Accrued since last localStorage flush (playing ticks only). */
  const pendingPlayMsRef = useRef(0);
  const playFlushAccRef = useRef(0);

  const syncPlayLayout = useEffectEvent((layout: TetrisLayout) => {
    const prev = playLayoutRef.current;
    if (
      prev &&
      prev.playX === layout.playX &&
      prev.playY === layout.playY &&
      prev.playW === layout.playW &&
      prev.playH === layout.playH &&
      prev.canvasW === layout.canvasW &&
      prev.canvasH === layout.canvasH
    ) {
      return;
    }
    playLayoutRef.current = layout;
    setPlayLayout(layout);
  });

  const paint = useEffectEvent(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const { cssW, cssH } = syncCanvasBackingStore(canvas, dpr);
    if (cssW <= 0 || cssH <= 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const layout = computeTetrisLayout(cssW, cssH);
    syncPlayLayout(layout);
    const engine = screenRef.current === "title" ? null : engineRef.current;
    renderTetris(ctx, layout, engine, {
      dimmed: screenRef.current !== "playing" && screenRef.current !== "title",
    });
  });

  const stopLoop = useEffectEvent(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  });

  const refreshPlayBudget = useEffectEvent(() => {
    const played = getTetrisPlayedMsToday();
    setPlayRemainingLabel(formatTetrisPlayRemaining(played));
    setDailyLimitReached(played >= TETRIS_DAILY_LIMIT_MS);
  });

  const flushPlayTime = useEffectEvent(() => {
    const pending = pendingPlayMsRef.current;
    if (pending <= 0) return getTetrisPlayedMsToday();
    pendingPlayMsRef.current = 0;
    playFlushAccRef.current = 0;
    const total = addTetrisPlayTime(pending);
    setPlayRemainingLabel(formatTetrisPlayRemaining(total));
    setDailyLimitReached(total >= TETRIS_DAILY_LIMIT_MS);
    return total;
  });

  /** Save score and kick the player out of the active round when the daily cap hits. */
  const enforceDailyLimit = useEffectEvent(() => {
    if (screenRef.current !== "playing" && screenRef.current !== "paused") {
      refreshPlayBudget();
      return;
    }
    flushPlayTime();
    stopLoop();
    softDropTouchRef.current = false;
    touchLeftRef.current = false;
    touchRightRef.current = false;
    keysRef.current.clear();
    void (async () => {
      await recordCurrentRun();
      setConfirmRestart(false);
      setGameOverInfo(null);
      screenRef.current = "title";
      setScreen("title");
      setDailyLimitReached(true);
      setPlayRemainingLabel(formatTetrisPlayRemaining(TETRIS_DAILY_LIMIT_MS));
      paint();
    })();
  });

  /** Persist the current run once (quit / restart / game over / unmount). */
  const recordCurrentRun = useEffectEvent(async (): Promise<GameOverInfo | null> => {
    const engine = engineRef.current;
    if (!engine) return null;
    if (engine.score <= 0 || runRecordedRef.current) {
      return gameOverInfoFromEngine(engine);
    }
    runRecordedRef.current = true;
    const result = await submitTetrisScore(engine.score);
    if (!result) return gameOverInfoFromEngine(engine);
    return gameOverInfoFromEngine(engine, {
      runRank: result.run_rank,
      personalBest: result.personal_best,
      personalBestRank: result.personal_best_rank,
    });
  });

  const handleGameOver = useEffectEvent(() => {
    // Flip screenRef sync so RAF / hard-drop cannot re-enter during score submit.
    if (screenRef.current !== "playing") return;
    flushPlayTime();
    screenRef.current = "gameover";
    stopLoop();
    void (async () => {
      const recorded = await recordCurrentRun();
      const engine = engineRef.current;
      setGameOverInfo(recorded ?? (engine ? gameOverInfoFromEngine(engine) : null));
      setScreen("gameover");
      paint();
    })();
  });

  const tick = useEffectEvent((ts: number) => {
    rafRef.current = 0;
    if (document.hidden || screenRef.current !== "playing") {
      lastTsRef.current = ts;
      paint();
      return;
    }
    const engine = engineRef.current;
    if (!engine) return;
    const last = lastTsRef.current ?? ts;
    const dt = Math.min(50, ts - last);
    lastTsRef.current = ts;

    pendingPlayMsRef.current += dt;
    playFlushAccRef.current += dt;
    if (playFlushAccRef.current >= 1000) {
      const total = flushPlayTime();
      if (total >= TETRIS_DAILY_LIMIT_MS) {
        enforceDailyLimit();
        return;
      }
    }

    // DAS / ARR for left-right hold (keyboard + touch)
    const keys = keysRef.current;
    const left =
      touchLeftRef.current || keys.has("ArrowLeft") || keys.has("KeyA");
    const right =
      touchRightRef.current || keys.has("ArrowRight") || keys.has("KeyD");
    const horizontal = left && !right ? "left" : right && !left ? "right" : null;
    if (!horizontal) {
      dasRef.current = { key: null, charged: false, acc: 0 };
    } else if (dasRef.current.key !== horizontal) {
      dasRef.current = { key: horizontal, charged: false, acc: 0 };
      if (horizontal === "left") engine.moveLeft();
      else engine.moveRight();
    } else {
      dasRef.current.acc += dt;
      const delay = dasRef.current.charged ? 50 : 170;
      if (dasRef.current.acc >= delay) {
        dasRef.current.acc = 0;
        dasRef.current.charged = true;
        if (horizontal === "left") engine.moveLeft();
        else engine.moveRight();
      }
    }

    const softHeld =
      softDropTouchRef.current || keys.has("ArrowDown") || keys.has("KeyS");
    const softDropping = softHeld && !softDropNeedsReleaseRef.current;
    const becameOver = engine.update(dt, softDropping);
    if (softDropping && engine.justLocked) {
      softDropNeedsReleaseRef.current = true;
      softDropTouchRef.current = false;
      keysRef.current.delete("ArrowDown");
      keysRef.current.delete("KeyS");
    }
    paint();
    if (becameOver || engine.phase === "gameover") {
      handleGameOver();
      return;
    }
    rafRef.current = requestAnimationFrame(tick);
  });

  const ensureLoop = useEffectEvent(() => {
    if (rafRef.current) return;
    if (document.hidden || screenRef.current !== "playing") return;
    lastTsRef.current = null;
    paint();
    rafRef.current = requestAnimationFrame(tick);
  });

  const setMenuScreen = (next: MenuScreen) => {
    if (screenRef.current === "playing" && next !== "playing") {
      flushPlayTime();
    }
    screenRef.current = next;
    setScreen(next);
    if (next === "playing") {
      ensureLoop();
    } else {
      stopLoop();
      paint();
    }
  };

  const loadLeaderboard = useEffectEvent(async (scope: GameScoreScope) => {
    setLeaderboardLoading(true);
    const board = await fetchTetrisLeaderboard(scope);
    setLeaderboard(board);
    setLeaderboardLoading(false);
  });

  const startGame = useEffectEvent(() => {
    flushPlayTime();
    if (isTetrisDailyLimitReached()) {
      setDailyLimitReached(true);
      setPlayRemainingLabel(formatTetrisPlayRemaining(TETRIS_DAILY_LIMIT_MS));
      if (screenRef.current === "playing" || screenRef.current === "paused") {
        enforceDailyLimit();
      } else {
        setMenuScreen("title");
      }
      return;
    }
    const engine = new TetrisEngine();
    engine.startNewGame();
    engineRef.current = engine;
    softDropTouchRef.current = false;
    softDropNeedsReleaseRef.current = false;
    touchLeftRef.current = false;
    touchRightRef.current = false;
    runRecordedRef.current = false;
    keysRef.current.clear();
    dasRef.current = { key: null, charged: false, acc: 0 };
    lastTsRef.current = null;
    pendingPlayMsRef.current = 0;
    playFlushAccRef.current = 0;
    setGameOverInfo(null);
    setConfirmRestart(false);
    setMenuScreen("playing");
  });

  const quitToTitle = useEffectEvent(() => {
    flushPlayTime();
    void recordCurrentRun();
    setConfirmRestart(false);
    setMenuScreen("title");
  });

  const restartAfterSaving = useEffectEvent(() => {
    void (async () => {
      flushPlayTime();
      await recordCurrentRun();
      startGame();
    })();
  });

  useEffect(() => {
    clearLegacyLocalTetrisScores();
    refreshPlayBudget();
  }, []);

  // If the fullscreen shell unmounts mid-run (e.g. leave Games tab), still save.
  useEffect(() => {
    return () => {
      stopLoop();
      flushPlayTime();
      const engine = engineRef.current;
      const scr = screenRef.current;
      if (
        !runRecordedRef.current &&
        engine &&
        engine.score > 0 &&
        (scr === "playing" || scr === "paused")
      ) {
        runRecordedRef.current = true;
        void submitTetrisScore(engine.score);
      }
    };
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        flushPlayTime();
        stopLoop();
        lastTsRef.current = null;
      } else if (screenRef.current === "playing") {
        if (isTetrisDailyLimitReached()) {
          enforceDailyLimit();
          return;
        }
        ensureLoop();
      } else {
        refreshPlayBudget();
        paint();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat && (e.code === "Space" || e.code === "KeyC" || e.code === "KeyX" || e.code === "KeyZ")) {
        return;
      }
      if (screenRef.current === "playing") {
        const engine = engineRef.current;
        if (!engine) return;
        switch (e.code) {
          case "ArrowLeft":
          case "KeyA":
          case "ArrowRight":
          case "KeyD":
          case "ArrowDown":
          case "KeyS":
            keysRef.current.add(e.code);
            e.preventDefault();
            break;
          case "ArrowUp":
          case "KeyX":
            engine.rotate(1);
            paint();
            e.preventDefault();
            break;
          case "KeyZ":
            engine.rotate(-1);
            paint();
            e.preventDefault();
            break;
          case "Space":
            softDropNeedsReleaseRef.current = true;
            softDropTouchRef.current = false;
            keysRef.current.delete("ArrowDown");
            keysRef.current.delete("KeyS");
            engine.hardDrop();
            paint();
            if (engine.phase === "gameover") handleGameOver();
            e.preventDefault();
            break;
          case "KeyC":
            engine.holdPiece();
            paint();
            e.preventDefault();
            break;
          case "KeyP":
          case "Escape":
            setMenuScreen("paused");
            e.preventDefault();
            break;
          default:
            break;
        }
        return;
      }

      if (screenRef.current === "paused") {
        if (e.code === "KeyP" || e.code === "Escape") {
          flushPlayTime();
          if (isTetrisDailyLimitReached()) {
            enforceDailyLimit();
            e.preventDefault();
            return;
          }
          setConfirmRestart(false);
          setMenuScreen("playing");
          e.preventDefault();
        }
        return;
      }

      if (screenRef.current === "title" && e.code === "Escape") {
        onExit();
        e.preventDefault();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      if (e.code === "ArrowDown" || e.code === "KeyS") {
        softDropNeedsReleaseRef.current = false;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [onExit]);

  useEffect(() => {
    const onResize = () => paint();
    window.addEventListener("resize", onResize);
    paint();
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Non-passive touchstart so iOS can't show the Copy/callout menu while holding DAS/soft-drop.
  useEffect(() => {
    if (screen !== "playing") return;
    const root = touchControlsRef.current;
    if (!root) return;
    const blockCallout = (e: TouchEvent) => {
      e.preventDefault();
    };
    root.addEventListener("touchstart", blockCallout, { passive: false });
    return () => root.removeEventListener("touchstart", blockCallout);
  }, [screen, playLayout]);

  const onControl = (action: string) => {
    if (screenRef.current !== "playing") return;
    const engine = engineRef.current;
    if (!engine) return;
    switch (action) {
      case "left":
        engine.moveLeft();
        break;
      case "right":
        engine.moveRight();
        break;
      case "soft":
        if (!softDropNeedsReleaseRef.current) engine.softDrop();
        break;
      case "hard":
        softDropNeedsReleaseRef.current = true;
        softDropTouchRef.current = false;
        engine.hardDrop();
        break;
      case "rotcw":
        engine.rotate(1);
        break;
      case "rotccw":
        engine.rotate(-1);
        break;
      case "hold":
        engine.holdPiece();
        break;
      case "pause":
        softDropTouchRef.current = false;
        touchLeftRef.current = false;
        touchRightRef.current = false;
        setMenuScreen("paused");
        return;
      default:
        break;
    }
    paint();
    if (engine.phase === "gameover") handleGameOver();
  };

  const highScoresBackRef = useRef<MenuScreen>("title");

  const openHighScores = () => {
    highScoresBackRef.current =
      screenRef.current === "gameover" ? "gameover" : "title";
    setMenuScreen("highscores");
    void loadLeaderboard(leaderboardScope);
  };

  const setLeaderboardScopeAndLoad = (scope: GameScoreScope) => {
    setLeaderboardScope(scope);
    void loadLeaderboard(scope);
  };

  const formatDate = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    } catch {
      return iso;
    }
  };

  const showTitleBackdrop =
    screen === "title" || screen === "controls" || (screen === "highscores" && !gameOverInfo);

  return (
    <div
      className="tetris-root relative flex h-full w-full flex-col bg-[#0b1220] select-none"
      style={{
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        WebkitTapHighlightColor: "transparent",
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {showTitleBackdrop ? (
        <TetrisBackdrop variant="menu" opacity={0.85} className="z-0" />
      ) : null}
      <canvas
        ref={canvasRef}
        className={`pointer-events-none absolute inset-0 h-full w-full select-none ${showTitleBackdrop ? "opacity-0" : ""}`}
      />

      {/* Safe-area exit on title */}
      {screen === "title" ? (
        <button
          type="button"
          onClick={onExit}
          className="absolute right-3 z-20 rounded-full border border-white/15 bg-black/40 p-2 text-white mt-[max(0.75rem,env(safe-area-inset-top))]"
          aria-label="Exit"
        >
          <CloseIcon className="h-5 w-5" />
        </button>
      ) : null}

      {/* Menus */}
      {screen === "title" ? (
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-4 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(3rem,env(safe-area-inset-top))]">
          <div className="mb-2 text-center">
            <h1 className="tetris-title-mark">TETRIS</h1>
            <p className="tetris-menu-sub mt-3">Clear lines. Don&apos;t top out.</p>
            {dailyLimitReached ? (
              <p className="tetris-menu-sub mt-3 max-w-xs text-amber-300">
                Daily 30 min limit reached. Come back tomorrow.
              </p>
            ) : (
              <p className="tetris-menu-sub mt-3 text-slate-400">
                {playRemainingLabel} left today
              </p>
            )}
          </div>
          <div className="tetris-menu-btns flex w-full flex-col items-center gap-3">
            <button
              type="button"
              className={`tetris-menu-btn ${dailyLimitReached ? "!opacity-40" : ""}`}
              disabled={dailyLimitReached}
              onClick={startGame}
            >
              Play
            </button>
            <button type="button" className="tetris-menu-btn" onClick={openHighScores}>
              High Scores
            </button>
            <button
              type="button"
              className="tetris-menu-btn"
              onClick={() => setMenuScreen("controls")}
            >
              Controls
            </button>
            <button type="button" className="tetris-menu-btn" onClick={onExit}>
              Exit
            </button>
          </div>
        </div>
      ) : null}

      {screen === "paused" ? (
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-3 px-6">
          <p className="tetris-title-mark mb-2" style={{ fontSize: "1.65rem" }}>
            Paused
          </p>
          {confirmRestart ? (
            <div className="tetris-menu-btns flex w-full flex-col items-center gap-3">
              <p className="tetris-menu-sub text-center">Restart? Score will be saved.</p>
              <button type="button" className="tetris-menu-btn" onClick={restartAfterSaving}>
                Confirm
              </button>
              <button
                type="button"
                className="tetris-menu-btn"
                onClick={() => setConfirmRestart(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="tetris-menu-btns flex w-full flex-col items-center gap-3">
              <button
                type="button"
                className="tetris-menu-btn"
                onClick={() => {
                  flushPlayTime();
                  if (isTetrisDailyLimitReached()) {
                    enforceDailyLimit();
                    return;
                  }
                  setMenuScreen("playing");
                }}
              >
                Resume
              </button>
              <button
                type="button"
                className="tetris-menu-btn"
                onClick={() => setConfirmRestart(true)}
              >
                Restart
              </button>
              <button type="button" className="tetris-menu-btn" onClick={quitToTitle}>
                Quit
              </button>
            </div>
          )}
        </div>
      ) : null}

      {screen === "gameover" && gameOverInfo ? (
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-3 px-6">
          <p className="tetris-title-mark" style={{ fontSize: "1.45rem" }}>
            Game Over
          </p>
          <p className="tetris-pixel-font text-[0.8rem] text-cyan-200">
            SCORE {gameOverInfo.score}
          </p>
          <p className="tetris-menu-sub">
            LVL {gameOverInfo.level} · LINES {gameOverInfo.lines}
          </p>
          {gameOverInfo.runRank != null ? (
            <p className="tetris-pixel-font text-[0.7rem] text-emerald-400">
              RUN RANK #{gameOverInfo.runRank}
            </p>
          ) : null}
          {gameOverInfo.personalBest != null ? (
            <p className="tetris-menu-sub">
              BEST {gameOverInfo.personalBest}
              {gameOverInfo.personalBestRank != null
                ? ` · #${gameOverInfo.personalBestRank}`
                : ""}
            </p>
          ) : null}
          <div className="tetris-menu-btns mt-2 flex w-full flex-col items-center gap-3">
            {dailyLimitReached ? (
              <p className="tetris-menu-sub mb-1 max-w-xs text-center text-amber-300">
                Daily 30 min limit reached. Come back tomorrow.
              </p>
            ) : null}
            <button
              type="button"
              className={`tetris-menu-btn ${dailyLimitReached ? "!opacity-40" : ""}`}
              disabled={dailyLimitReached}
              onClick={startGame}
            >
              Play Again
            </button>
            <button type="button" className="tetris-menu-btn" onClick={openHighScores}>
              High Scores
            </button>
            <button
              type="button"
              className="tetris-menu-btn"
              onClick={() => setMenuScreen("title")}
            >
              Exit
            </button>
          </div>
        </div>
      ) : null}

      {screen === "highscores" ? (
        <div className="relative z-10 flex flex-1 flex-col px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(3.5rem,env(safe-area-inset-top))]">
          <p className="tetris-title-mark mb-3 text-center" style={{ fontSize: "1.25rem" }}>
            High Scores
          </p>
          <div className="mx-auto mb-3 flex w-full max-w-sm gap-2">
            <button
              type="button"
              className={`tetris-menu-btn !max-w-none !px-2 !py-2 !text-[0.55rem] ${
                leaderboardScope === "all" ? "" : "!opacity-50"
              }`}
              onClick={() => setLeaderboardScopeAndLoad("all")}
            >
              All Time
            </button>
            <button
              type="button"
              className={`tetris-menu-btn !max-w-none !px-2 !py-2 !text-[0.55rem] ${
                leaderboardScope === "friends" ? "" : "!opacity-50"
              }`}
              onClick={() => setLeaderboardScopeAndLoad("friends")}
            >
              Friends
            </button>
          </div>
          <div className="mx-auto w-full max-w-sm flex-1 overflow-y-auto border-[3px] border-cyan-400/50 bg-black/60">
            {leaderboardLoading ? (
              <p className="tetris-menu-sub p-4 text-center">Loading...</p>
            ) : !leaderboard ? (
              <p className="tetris-menu-sub p-4 text-center">Could not load scores.</p>
            ) : (
              <div className="divide-y divide-white/10">
                <div className="px-3 py-3">
                  <p className="tetris-pixel-font text-[0.55rem] text-cyan-300">YOU</p>
                  {leaderboard.me.personal_best == null ? (
                    <p className="tetris-menu-sub mt-1">No scores yet.</p>
                  ) : (
                    <p className="tetris-pixel-font mt-1 text-[0.75rem] text-white">
                      #{leaderboard.me.rank}
                      {leaderboard.total > 0 ? ` of ${leaderboard.total}` : ""} ·{" "}
                      {leaderboard.me.personal_best}
                      <span className="ml-2 text-slate-400">@{leaderboard.me.username}</span>
                    </p>
                  )}
                </div>
                <div className="px-3 py-3">
                  <p className="tetris-pixel-font mb-2 text-[0.55rem] text-cyan-300">
                    BOARD · {leaderboardScope === "friends" ? "FRIENDS" : "ALL"}
                  </p>
                  {leaderboard.top.length === 0 ? (
                    <p className="tetris-menu-sub">No scores yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {leaderboard.top.map((row) => (
                        <li key={`${row.user_id}-${row.score}-${row.created_at}`} className="flex items-center gap-3">
                          <span className="tetris-pixel-font w-7 text-[0.7rem] text-slate-400">
                            #{row.rank}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="tetris-pixel-font truncate text-[0.7rem] text-white">
                              {row.username}
                            </p>
                            <p className="tetris-pixel-font mt-0.5 text-[0.55rem] text-slate-400">
                              {row.score} · {formatDate(row.created_at)}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="tetris-menu-btns mx-auto mt-3 flex w-full max-w-sm flex-col items-center gap-2">
            <button
              type="button"
              className="tetris-menu-btn"
              onClick={() => setMenuScreen(highScoresBackRef.current)}
            >
              Back
            </button>
          </div>
        </div>
      ) : null}

      {screen === "controls" ? (
        <div className="relative z-10 flex flex-1 flex-col px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(3.5rem,env(safe-area-inset-top))]">
          <p className="tetris-title-mark mb-3 text-center" style={{ fontSize: "1.25rem" }}>
            Controls
          </p>
          <div className="tetris-pixel-font mx-auto w-full max-w-sm flex-1 overflow-y-auto border-[3px] border-cyan-400/50 bg-black/60 p-4 text-[0.65rem] leading-relaxed text-slate-200 space-y-3">
            <div>
              <p className="mb-1 text-cyan-300">Keyboard</p>
              <ul className="space-y-1 text-slate-300">
                <li>← → — Move</li>
                <li>↓ — Soft drop</li>
                <li>↑ / X — Rotate CW</li>
                <li>Z — Rotate CCW</li>
                <li>Space — Hard drop</li>
                <li>C — Hold</li>
                <li>P / Esc — Pause</li>
              </ul>
            </div>
            <div>
              <p className="mb-1 text-cyan-300">Touch</p>
              <ul className="space-y-1 text-slate-300">
                <li>← ↓ → under board</li>
                <li>HOLD · DROP left of board</li>
                <li>↺ · ↻ right of board</li>
                <li>Pause (II) top-right</li>
              </ul>
            </div>
          </div>
          <div className="tetris-menu-btns mx-auto mt-3 flex w-full max-w-sm flex-col items-center">
            <button
              type="button"
              className="tetris-menu-btn"
              onClick={() => setMenuScreen("title")}
            >
              Back
            </button>
          </div>
        </div>
      ) : null}

      {screen === "playing" ? (
        <button
          type="button"
          aria-label="Pause"
          className="tetris-ctrl-pause absolute right-3 z-20 mt-[max(0.75rem,env(safe-area-inset-top))]"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            e.preventDefault();
            onControl("pause");
          }}
        >
          II
        </button>
      ) : null}

      {/* Touch controls — sides of board + L/D/R directly under it */}
      {screen === "playing" && playLayout ? (
        <div
          ref={touchControlsRef}
          className="pointer-events-none absolute inset-0 z-10 select-none [-webkit-touch-callout:none]"
          style={{
            touchAction: "none",
            userSelect: "none",
            WebkitUserSelect: "none",
            WebkitTouchCallout: "none",
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div
            className="pointer-events-auto absolute"
            style={{
              left: 6,
              top: playLayout.playY,
              width: Math.max(44, playLayout.playX - 12),
              height: playLayout.playH,
            }}
          >
            <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2">
              <button
                type="button"
                aria-label="Hold"
                className="tetris-ctrl tetris-ctrl-side tetris-ctrl-hold w-full"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => {
                  e.preventDefault();
                  onControl("hold");
                }}
              >
                HOLD
              </button>
            </div>
            <button
              type="button"
              aria-label="Hard drop"
              className="tetris-ctrl tetris-ctrl-side tetris-ctrl-drop absolute bottom-0 left-0 right-0"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                onControl("hard");
              }}
            >
              DROP
            </button>
          </div>
          <div
            className="pointer-events-auto absolute"
            style={{
              left: playLayout.playX + playLayout.playW + 6,
              top: playLayout.playY,
              width: Math.max(44, playLayout.canvasW - (playLayout.playX + playLayout.playW) - 12),
              height: playLayout.playH,
            }}
          >
            <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2">
              <button
                type="button"
                aria-label="Rotate counter-clockwise"
                className="tetris-ctrl tetris-ctrl-side tetris-ctrl-rotccw w-full"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => {
                  e.preventDefault();
                  onControl("rotccw");
                }}
              >
                ↺
              </button>
            </div>
            <button
              type="button"
              aria-label="Rotate clockwise"
              className="tetris-ctrl tetris-ctrl-side tetris-ctrl-rotcw absolute bottom-0 left-0 right-0"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                onControl("rotcw");
              }}
            >
              ↻
            </button>
          </div>
          <div
            className="pointer-events-auto absolute flex gap-2 px-2.5"
            style={{
              left: 0,
              right: 0,
              top: playLayout.playY + playLayout.playH + 8,
            }}
          >
            <button
              type="button"
              aria-label="Move left"
              className="tetris-ctrl tetris-ctrl-lg tetris-ctrl-left"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchRightRef.current = false;
                touchLeftRef.current = true;
                dasRef.current = { key: null, charged: false, acc: 0 };
              }}
              onPointerUp={() => {
                touchLeftRef.current = false;
              }}
              onPointerCancel={() => {
                touchLeftRef.current = false;
              }}
            >
              ←
            </button>
            <button
              type="button"
              aria-label="Soft drop"
              className="tetris-ctrl tetris-ctrl-lg tetris-ctrl-soft"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                softDropNeedsReleaseRef.current = false;
                softDropTouchRef.current = true;
                onControl("soft");
              }}
              onPointerUp={() => {
                softDropTouchRef.current = false;
                softDropNeedsReleaseRef.current = false;
              }}
              onPointerCancel={() => {
                softDropTouchRef.current = false;
                softDropNeedsReleaseRef.current = false;
              }}
            >
              ↓
            </button>
            <button
              type="button"
              aria-label="Move right"
              className="tetris-ctrl tetris-ctrl-lg tetris-ctrl-right"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchLeftRef.current = false;
                touchRightRef.current = true;
                dasRef.current = { key: null, charged: false, acc: 0 };
              }}
              onPointerUp={() => {
                touchRightRef.current = false;
              }}
              onPointerCancel={() => {
                touchRightRef.current = false;
              }}
            >
              →
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
