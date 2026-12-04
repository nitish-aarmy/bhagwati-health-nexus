import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AlertTriangle, BookmarkPlus, History, Plus, Search, Star, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { recordAudit } from "@/lib/audit";
import { TEST_CATEGORIES } from "@/lib/data";
import type { AppRole } from "@/lib/roles";
import {
  RX_DOSE_NOTE,
  RX_DURATIONS,
  RX_FOOD_TIMINGS,
  RX_FREQUENCIES,
  RX_MEDICINE_CATALOG,
  containsNsaid,
  emptyMedicine,
  findLastRxForPatient,
  isDengueContext,
  normalizeTemplateRow,
  repeatLastRx,
  sameMedicine,
  applyTemplate,
  type RxDraft,
  type RxMedicine,
  type RxTemplate,
} from "@/lib/rx-templates";
import { cn } from "@/lib/utils";

const PRESCRIBER_ROLES: AppRole[] = ["super_admin", "owner", "admin", "doctor"];

type AppointmentLike = {
  id: string;
  patient_id: string;
  scheduled_at: string;
  diagnosis?: string | null;
  prescription?: string | null;
};

type FavouriteRow = RxMedicine & { id: string };

function useRxTemplates() {
  return useQuery({
    queryKey: ["rx-templates"],
    queryFn: async (): Promise<RxTemplate[]> => {
      const { data, error } = await supabase
        .from("rx_templates")
        .select("*")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []).map((row) => normalizeTemplateRow(row as Record<string, unknown>));
    },
  });
}

function useRxFavourites(enabled: boolean) {
  return useQuery({
    queryKey: ["rx-favourites"],
    enabled,
    queryFn: async (): Promise<FavouriteRow[]> => {
      const { data, error } = await supabase
        .from("rx_favourite_medicines")
        .select("*")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []).map((row) => ({
        id: String(row.id),
        name: String(row.name ?? ""),
        dose: String(row.dose ?? ""),
        frequency: String(row.frequency ?? ""),
        duration: String(row.duration ?? ""),
        food: String(row.food ?? ""),
      }));
    },
  });
}

function Chip({
  active,
  onClick,
  children,
  className,
  title,
  testId,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
  title?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-primary bg-primary text-primary-foreground shadow-sm"
          : "border-border bg-background text-foreground hover:border-primary/50 hover:bg-primary/5",
        className,
      )}
    >
      {children}
    </button>
  );
}

function MiniChip({
  active,
  onClick,
  children,
  label,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 min-w-12 items-center justify-center rounded-lg border px-2.5 text-xs font-semibold transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background hover:border-primary/50 hover:bg-primary/5",
      )}
    >
      {children}
    </button>
  );
}

export function RxQuickPanel({
  draft,
  onChange,
  roles,
  appointments,
  patientId,
  appointmentId,
}: {
  draft: RxDraft;
  onChange: (next: RxDraft) => void;
  roles: AppRole[];
  appointments: ReadonlyArray<AppointmentLike>;
  patientId: string;
  appointmentId: string;
}) {
  const queryClient = useQueryClient();
  const canSaveOwn = roles.some((r) => PRESCRIBER_ROLES.includes(r));
  const templatesQuery = useRxTemplates();
  const favouritesQuery = useRxFavourites(canSaveOwn);
  const [search, setSearch] = useState("");
  const [templateName, setTemplateName] = useState<string | null>(null);
  const [appliedName, setAppliedName] = useState<string | null>(null);

  const templates = templatesQuery.data ?? [];
  const systemTemplates = templates.filter((t) => t.scope === "system");
  const myTemplates = templates.filter((t) => t.scope === "personal");
  const favourites = useMemo(() => favouritesQuery.data ?? [], [favouritesQuery.data]);

  const lastRx = useMemo(
    () => findLastRxForPatient(appointments, patientId, appointmentId),
    [appointments, patientId, appointmentId],
  );

  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const pool: Array<{ name: string; dose: string; favourite?: FavouriteRow }> = [
      ...favourites.map((f) => ({ name: f.name, dose: f.dose, favourite: f })),
      ...RX_MEDICINE_CATALOG,
    ];
    const seen = new Set<string>();
    return pool
      .filter((m) => `${m.name} ${m.dose}`.toLowerCase().includes(q))
      .filter((m) => {
        const key = `${m.name.toLowerCase()}|${m.dose.toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 8);
  }, [search, favourites]);

  const setMedicines = (medicines: RxMedicine[]) => onChange({ ...draft, medicines });

  const updateMedicine = (index: number, patch: Partial<RxMedicine>) =>
    setMedicines(draft.medicines.map((m, i) => (i === index ? { ...m, ...patch } : m)));

  const addMedicine = (m: Partial<RxMedicine> & { name: string }) => {
    if (draft.medicines.some((x) => sameMedicine(x, { name: m.name, dose: m.dose ?? "" }))) {
      toast.info(`${m.name} is already in the prescription`);
      return;
    }
    setMedicines([...draft.medicines, { ...emptyMedicine(m.name, m.dose ?? ""), ...m }]);
    setSearch("");
  };

  const saveTemplate = useMutation({
    mutationFn: async (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Give the template a name");
      const { data, error } = await supabase
        .from("rx_templates")
        .insert({
          scope: "personal",
          name: trimmed,
          diagnosis: draft.diagnosis.trim(),
          medicines: draft.medicines as never,
          advice: draft.advice.trim(),
          tests: draft.tests as never,
          free_text: draft.freeText.trim(),
        })
        .select()
        .single();
      if (error) {
        if (error.code === "23505" || /duplicate/i.test(error.message)) {
          throw new Error(`You already have a template named "${trimmed}"`);
        }
        throw error;
      }
      await recordAudit({
        action: "rx_template.saved",
        entity: "rx_templates",
        entityId: data?.id ?? null,
      });
    },
    onSuccess: () => {
      toast.success("Saved to My templates");
      setTemplateName(null);
      void queryClient.invalidateQueries({ queryKey: ["rx-templates"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteTemplate = useMutation({
    mutationFn: async (template: RxTemplate) => {
      const { error } = await supabase.from("rx_templates").delete().eq("id", template.id);
      if (error) throw error;
      await recordAudit({
        action: "rx_template.deleted",
        entity: "rx_templates",
        entityId: template.id,
      });
    },
    onSuccess: () => {
      toast.success("Template removed");
      void queryClient.invalidateQueries({ queryKey: ["rx-templates"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleFavourite = useMutation({
    mutationFn: async (m: RxMedicine) => {
      const existing = favourites.find((f) => sameMedicine(f, m));
      if (existing) {
        const { error } = await supabase
          .from("rx_favourite_medicines")
          .delete()
          .eq("id", existing.id);
        if (error) throw error;
        return "removed" as const;
      }
      const { error } = await supabase.from("rx_favourite_medicines").insert({
        name: m.name.trim(),
        dose: m.dose.trim(),
        frequency: m.frequency,
        duration: m.duration,
        food: m.food,
      });
      if (error) throw error;
      return "added" as const;
    },
    onSuccess: (result) => {
      toast.success(result === "added" ? "Starred in My favourites" : "Removed from My favourites");
      void queryClient.invalidateQueries({ queryKey: ["rx-favourites"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const dengueWarning =
    isDengueContext(draft.diagnosis, appliedName ?? undefined) && containsNsaid(draft.medicines);

  return (
    <div className="space-y-4" data-testid="rx-quick-panel">
      {/* One-tap templates */}
      <section className="space-y-2 rounded-2xl border border-primary/15 bg-primary/[0.03] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">⚡ One-tap templates</p>
          {lastRx && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5 rounded-full"
              data-testid="rx-repeat-last"
              onClick={() => {
                onChange(repeatLastRx(draft, lastRx));
                setAppliedName(null);
              }}
            >
              <History className="size-3.5" /> Last Rx for this patient (
              {new Date(lastRx.scheduledAt).toLocaleDateString("en-IN")}): Repeat
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Diagnosis templates">
          {systemTemplates.map((t) => (
            <Chip
              key={t.id}
              testId={`rx-template-${t.id.slice(-2)}`}
              onClick={() => {
                onChange(applyTemplate(draft, t));
                setAppliedName(t.name);
              }}
            >
              {t.name}
            </Chip>
          ))}
          {templatesQuery.isLoading && (
            <span className="text-xs text-muted-foreground">Loading templates…</span>
          )}
        </div>
        {myTemplates.length > 0 && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="My templates">
            <span className="text-xs font-semibold text-muted-foreground">My templates:</span>
            {myTemplates.map((t) => (
              <span key={t.id} className="inline-flex items-center">
                <Chip
                  className="rounded-r-none border-amber-300 bg-amber-50"
                  onClick={() => {
                    onChange(applyTemplate(draft, t));
                    setAppliedName(t.name);
                  }}
                >
                  <Star className="size-3.5 fill-amber-400 text-amber-500" /> {t.name}
                </Chip>
                {canSaveOwn && (
                  <button
                    type="button"
                    aria-label={`Delete my template ${t.name}`}
                    className="inline-flex min-h-9 items-center rounded-r-full border border-l-0 border-amber-300 bg-amber-50 px-2 text-muted-foreground hover:text-destructive"
                    onClick={() => deleteTemplate.mutate(t)}
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        <p className="flex items-start gap-1.5 text-xs text-amber-800" data-testid="rx-dose-note">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {RX_DOSE_NOTE}
        </p>
      </section>

      {/* Diagnosis */}
      <div className="space-y-2">
        <Label htmlFor="opd-diagnosis">Clinical Diagnosis</Label>
        <Input
          id="opd-diagnosis"
          value={draft.diagnosis}
          onChange={(e) => onChange({ ...draft, diagnosis: e.target.value })}
          placeholder="e.g. Acute Viral Fever / Acid Peptic Disease / Hypertension"
        />
        {dengueWarning && (
          <p className="text-xs font-semibold text-destructive" role="alert">
            Dengue: NSAIDs (ibuprofen, diclofenac, aspirin) are contraindicated. Remove them.
          </p>
        )}
      </div>

      {/* Medicines */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>℞ Medicines</Label>
          {canSaveOwn && (
            <span className="text-xs text-muted-foreground">★ star = save to My favourites</span>
          )}
        </div>

        {favourites.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="My favourite medicines"
          >
            <span className="text-xs font-semibold text-muted-foreground">★ Favourites:</span>
            {favourites.map((f) => (
              <Chip
                key={f.id}
                className="border-amber-300"
                onClick={() =>
                  addMedicine({
                    name: f.name,
                    dose: f.dose,
                    frequency: f.frequency,
                    duration: f.duration,
                    food: f.food,
                  })
                }
              >
                + {[f.name, f.dose].filter(Boolean).join(" ")}
              </Chip>
            ))}
          </div>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search medicine"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const first = searchResults[0];
                if (first) addMedicine({ name: first.name, dose: first.dose });
                else if (search.trim()) addMedicine({ name: search.trim() });
              }
            }}
            placeholder="Search medicine (e.g. para) — tap a result, or press Enter to add what you typed"
          />
          {search.trim() && (
            <div className="mt-2 flex flex-wrap gap-2" data-testid="rx-search-results">
              {searchResults.map((m) => (
                <Chip
                  key={`${m.name}|${m.dose}`}
                  onClick={() => addMedicine({ name: m.name, dose: m.dose })}
                >
                  <Plus className="size-3.5" /> {[m.name, m.dose].filter(Boolean).join(" ")}
                </Chip>
              ))}
              {!searchResults.some((m) => m.name.toLowerCase() === search.trim().toLowerCase()) && (
                <Chip onClick={() => addMedicine({ name: search.trim() })}>
                  <Plus className="size-3.5" /> Add “{search.trim()}”
                </Chip>
              )}
            </div>
          )}
        </div>

        {draft.medicines.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
            Tap a template above, a favourite, or search to add medicines.
          </p>
        ) : (
          <ul className="space-y-2" data-testid="rx-medicine-list">
            {draft.medicines.map((m, index) => {
              const starred = favourites.some((f) => sameMedicine(f, m));
              return (
                <li
                  key={`${index}-${m.name}`}
                  className="rounded-xl border border-border/70 bg-card p-2.5"
                  data-testid="rx-medicine-row"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-5 text-sm font-semibold text-muted-foreground">
                      {index + 1}.
                    </span>
                    <Input
                      aria-label={`Medicine ${index + 1} name`}
                      className="h-9 flex-1 font-medium"
                      value={m.name}
                      onChange={(e) => updateMedicine(index, { name: e.target.value })}
                    />
                    <Input
                      aria-label={`Medicine ${index + 1} dose`}
                      className="h-9 w-32"
                      value={m.dose}
                      onChange={(e) => updateMedicine(index, { dose: e.target.value })}
                      placeholder="Dose"
                    />
                    {canSaveOwn && (
                      <button
                        type="button"
                        aria-label={`${starred ? "Unstar" : "Star"} ${m.name}`}
                        aria-pressed={starred}
                        className="rounded-md p-1.5 hover:bg-amber-50"
                        onClick={() => toggleFavourite.mutate(m)}
                      >
                        <Star
                          className={cn(
                            "size-5",
                            starred ? "fill-amber-400 text-amber-500" : "text-muted-foreground",
                          )}
                        />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${m.name}`}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setMedicines(draft.medicines.filter((_, i) => i !== index))}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 pl-7">
                    <div
                      className="flex items-center gap-1"
                      role="group"
                      aria-label={`Frequency for ${m.name}`}
                    >
                      {RX_FREQUENCIES.map((f) => (
                        <MiniChip
                          key={f}
                          label={`${m.name} frequency ${f}`}
                          active={m.frequency === f}
                          onClick={() =>
                            updateMedicine(index, { frequency: m.frequency === f ? "" : f })
                          }
                        >
                          {f}
                        </MiniChip>
                      ))}
                    </div>
                    <div
                      className="flex items-center gap-1"
                      role="group"
                      aria-label={`Duration for ${m.name}`}
                    >
                      {RX_DURATIONS.map((d) => (
                        <MiniChip
                          key={d}
                          label={`${m.name} duration ${d}`}
                          active={m.duration === d}
                          onClick={() =>
                            updateMedicine(index, { duration: m.duration === d ? "" : d })
                          }
                        >
                          {d.replace(" days", "d")}
                        </MiniChip>
                      ))}
                    </div>
                    <div
                      className="flex items-center gap-1"
                      role="group"
                      aria-label={`Food timing for ${m.name}`}
                    >
                      {RX_FOOD_TIMINGS.map((f) => (
                        <MiniChip
                          key={f}
                          label={`${m.name} ${f}`}
                          active={m.food === f}
                          onClick={() => updateMedicine(index, { food: m.food === f ? "" : f })}
                        >
                          {f}
                        </MiniChip>
                      ))}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Advice + tests */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="rx-advice">Advice</Label>
          <Textarea
            id="rx-advice"
            rows={3}
            value={draft.advice}
            onChange={(e) => onChange({ ...draft, advice: e.target.value })}
            placeholder="Diet, rest, warning signs…"
          />
        </div>
        <div className="space-y-2">
          <Label>Tests advised</Label>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tests advised">
            {TEST_CATEGORIES.map((c) => {
              const active = draft.tests.includes(c.name);
              return (
                <MiniChip
                  key={c.id}
                  label={`Test ${c.name}`}
                  active={active}
                  onClick={() =>
                    onChange({
                      ...draft,
                      tests: active
                        ? draft.tests.filter((t) => t !== c.name)
                        : [...draft.tests, c.name],
                    })
                  }
                >
                  {c.name}
                </MiniChip>
              );
            })}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="opd-prescription">
          ℞ Extra free text (optional) — Prescription (Medicines, Dosage & Duration)
        </Label>
        <Textarea
          id="opd-prescription"
          rows={2}
          value={draft.freeText}
          onChange={(e) => onChange({ ...draft, freeText: e.target.value })}
          placeholder="Anything not covered above (optional)"
        />
      </div>

      {canSaveOwn && (
        <div className="flex flex-wrap items-center gap-2">
          {templateName === null ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 rounded-full"
              onClick={() => setTemplateName(draft.diagnosis.trim())}
            >
              <BookmarkPlus className="size-3.5" /> Save current Rx as my template
            </Button>
          ) : (
            <>
              <Input
                aria-label="Template name"
                className="h-9 w-56"
                value={templateName}
                autoFocus
                onChange={(e) => setTemplateName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveTemplate.mutate(templateName);
                  }
                }}
                placeholder="Template name"
              />
              <Button
                type="button"
                size="sm"
                disabled={saveTemplate.isPending}
                onClick={() => saveTemplate.mutate(templateName)}
              >
                Save template
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setTemplateName(null)}>
                Cancel
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
