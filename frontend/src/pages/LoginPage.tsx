import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Flame, Lock } from "lucide-react";
import { apiClient } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";

export function LoginPage() {
  const navigate = useNavigate();
  const setUser = useAppStore((s) => s.setUser);
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("admin");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await apiClient.login(username, password);
      localStorage.setItem("fg_token", res.access_token);
      setUser({ username: res.username, role: res.role });
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-md rounded-card border border-fgborder bg-surface p-8 shadow-2xl space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-card bg-accent text-white shadow-accentGlow">
            <Flame className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-fgtext">FireGuard Nexus</h1>
          <p className="text-xs text-fgmuted">
            Nepal Forest-Fire Early-Warning Command Center
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-fgmuted mb-1">Username</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-sm text-fgtext outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-fgmuted mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-sm text-fgtext outline-none focus:border-accent"
            />
          </div>

          {error && <div className="rounded-ctrl bg-red-500/15 px-3 py-2 text-xs text-red-300">{error}</div>}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-ctrl bg-accent py-2.5 text-sm font-semibold text-white hover:bg-accent-hover shadow-accentGlow"
          >
            <Lock className="h-4 w-4" />
            {loading ? "Signing in..." : "Sign in to Command Center"}
          </button>
        </form>

        <div className="rounded-ctrl border border-fgborder bg-elevated/60 px-3 py-2 text-center text-[11px] font-mono-num text-fgmuted">
          Exhibition demo credentials: <span className="text-fgtext font-semibold">admin / admin</span>
        </div>
      </div>
    </div>
  );
}
