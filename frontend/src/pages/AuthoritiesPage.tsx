import React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PhoneCall, ShieldAlert } from "lucide-react";
import { apiClient } from "@/api/client";
import { haversineKm } from "@/api/mockData";
import type { Authority, Site } from "@/api/types";
import { NepalFireMap } from "@/components/map/NepalFireMap";
import { EmptyState } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

export function AuthoritiesPage({
  authorities,
  sites,
}: {
  authorities: Authority[];
  sites: Site[];
}) {
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);

  const handleDryRunTest = async (auth: Authority) => {
    const nearestSite = [...sites].sort(
      (a, b) => haversineKm(auth.lat, auth.lon, a.lat, a.lon) - haversineKm(auth.lat, auth.lon, b.lat, b.lon)
    )[0];
    if (!nearestSite) return;
    await apiClient.triggerDemoScenario(nearestSite.id, "fire_detected");
    await qc.invalidateQueries({ queryKey: ["alerts"] });
    addToast({
      title: `Dry-run test sent via ${auth.name}`,
      description: `Simulated alert dispatched to ${auth.phone} (dry_run).`,
      level: "VERY_HIGH",
      siteId: nearestSite.id,
    });
  };

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold text-fgtext">Emergency Response Authorities</h1>
        <p className="text-xs text-fgmuted">
          Placeholder forest offices, fire stations, police, and ward posts across Nepal (dry-run numbers).
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="h-[360px] overflow-hidden rounded-card border border-fgborder bg-surface">
          <NepalFireMap sites={[]} authorities={authorities} hotspots={[]} />
        </div>

        <div className="overflow-x-auto rounded-card border border-fgborder bg-surface max-h-[360px]">
          {authorities.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="No authorities configured"
              description="Seed authorities to enable nearest-2 responder matching."
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-fgborder bg-elevated text-[11px] uppercase tracking-wider text-fgmuted">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3 text-right">Test</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-fgborder">
                {authorities.map((a) => (
                  <tr key={a.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-fgtext">{a.name}</div>
                      <div className="text-[11px] text-fgmuted">{a.district}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-fgmuted">{a.type}</td>
                    <td className="px-4 py-2.5 font-mono-num text-fgtext">{a.phone}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleDryRunTest(a)}
                        className="focus-ring inline-flex items-center gap-1 rounded-ctrl border border-fgborder bg-elevated px-2.5 py-1 text-[11px] font-semibold text-fgtext hover:border-accent/50"
                      >
                        <PhoneCall className="h-3 w-3 text-accent" />
                        Test
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
