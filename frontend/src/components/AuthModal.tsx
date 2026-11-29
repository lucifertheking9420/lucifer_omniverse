import { useState } from "react";
import { KeyRound, X } from "lucide-react";
import { getAuthConfig, saveAuthConfig, type AuthConfig } from "../api/client";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function AuthModal({ open, onClose, onSaved }: AuthModalProps) {
  const initial = getAuthConfig();
  const [mode, setMode] = useState<AuthConfig["mode"]>(initial.mode);
  const [token, setToken] = useState(initial.token);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveAuthConfig({ mode, token: mode === "none" ? "" : token.trim() });
    onSaved();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl border border-slate-800 bg-[#111827] p-5 shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-cyan-400" />
            <h2 className="text-base font-bold text-slate-100">API Auth Credentials</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1.5 text-xs text-slate-400">
          Optional for public deployments when backend <code className="text-cyan-300">AUTH_ENABLED=true</code>.
          Stored locally in this browser.
        </p>

        <form onSubmit={handleSave} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">Auth Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as AuthConfig["mode"])}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-cyan-500"
            >
              <option value="none">Disabled (Personal Local Mode)</option>
              <option value="api_key">X-API-Key Header</option>
              <option value="bearer">JWT Bearer Token</option>
            </select>
          </div>

          {mode !== "none" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                {mode === "api_key" ? "API Key" : "Bearer JWT"}
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste key or token..."
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
