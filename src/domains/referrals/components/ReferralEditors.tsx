import { type ReactNode, useEffect, useMemo, useState } from "react";
import type {
  DoctorProfile,
  InvestigationRecord,
  SurgicalProcedureEntry,
} from "@/features/referral-summary/types";
import { useQuery } from "@tanstack/react-query";
import { FileText, Plus, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatDateDMY } from "@/lib/utils";
import {
  INVESTIGATION_TEST_LIBRARY,
  SURGICAL_PROCEDURE_LIBRARY,
  type InvestigationTestTemplate,
} from "@/features/referral-summary/library";
import { toast } from "sonner";

import {
  ALL_REPORTS_ATTACHED_LABEL,
  ALL_REPORTS_ATTACHED_TEST_ID,
  DEFAULT_DOCTOR_PROFILE,
  DOCTOR_LIBRARY_KEY,
  INVESTIGATION_CUSTOM_LIBRARY_KEY,
  SURGICAL_PROCEDURE_LIBRARY_KEY,
  createId,
  doctorDisplayName,
  normalizeDetail,
  toInvestigationId,
  toUpper,
} from "../lib/referral-document";

export function SectionCard({
  title,
  description,
  icon: Icon,
  children,
}: {
  title: string;
  description: string;
  icon: typeof FileText;
  children: ReactNode;
}) {
  return (
    <section className="neo space-y-4 p-4">
      <header>
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          <Icon className="size-4 text-primary" /> {title}
        </h2>
        <p className="text-xs text-muted-foreground">{description}</p>
      </header>
      {children}
    </section>
  );
}

export function SurgicalProcedureEditor({
  value,
  onChange,
}: {
  value: SurgicalProcedureEntry[];
  onChange: (next: SurgicalProcedureEntry[]) => void;
}) {
  const [libraryItems, setLibraryItems] = useState<string[]>(() =>
    Array.from(new Set(SURGICAL_PROCEDURE_LIBRARY.map(normalizeDetail))),
  );
  const [selectedProcedure, setSelectedProcedure] = useState("");
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editingFinding, setEditingFinding] = useState("");
  const [newProcedure, setNewProcedure] = useState("");
  const [isAddProcedureDialogOpen, setIsAddProcedureDialogOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(SURGICAL_PROCEDURE_LIBRARY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as string[];
      if (!Array.isArray(parsed)) return;

      const normalizedStored = parsed
        .map((item) => toUpper(normalizeDetail(String(item))))
        .filter((item) => item.trim().length > 0);

      if (normalizedStored.length === 0) return;
      setLibraryItems((prev) => Array.from(new Set([...prev, ...normalizedStored])));
    } catch {
      // Ignore malformed local storage values.
    }
  }, []);

  const addProcedureToDraft = () => {
    const procedure = toUpper(normalizeDetail(selectedProcedure.trim()));
    if (!procedure) return;
    onChange([
      ...value,
      {
        id: createId(),
        procedure,
        finding: "",
      },
    ]);
    setSelectedProcedure("");
  };

  const removeProcedureEntry = (id: string) => {
    onChange(value.filter((entry) => entry.id !== id));
  };

  const startEditEntry = (entry: SurgicalProcedureEntry) => {
    setEditingEntryId(entry.id);
    setEditingFinding(normalizeDetail(entry.finding));
  };

  const saveEntryEdit = () => {
    if (!editingEntryId) return;
    onChange(
      value.map((entry) =>
        entry.id === editingEntryId
          ? {
              ...entry,
              finding: editingFinding,
            }
          : entry,
      ),
    );
    setEditingEntryId(null);
    setEditingFinding("");
  };

  const addNewProcedureToLibrary = () => {
    const procedure = toUpper(normalizeDetail(newProcedure.trim()));
    if (!procedure) return;

    const alreadyExists = libraryItems.some(
      (item) => item.toLowerCase() === procedure.toLowerCase(),
    );
    if (alreadyExists) {
      setSelectedProcedure(procedure);
      setNewProcedure("");
      toast.success("Procedure already available in list");
      return;
    }

    const nextLibrary = [...libraryItems, procedure];
    setLibraryItems(nextLibrary);
    setSelectedProcedure(procedure);
    setNewProcedure("");

    if (typeof window !== "undefined") {
      window.localStorage.setItem(SURGICAL_PROCEDURE_LIBRARY_KEY, JSON.stringify(nextLibrary));
    }

    toast.success("New surgical procedure saved for future use");
  };

  return (
    <div className="space-y-2 rounded-2xl border border-border/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Surgical Procedure</p>
        <Badge variant="secondary">{value.length} added</Badge>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Select value={selectedProcedure} onValueChange={setSelectedProcedure}>
          <SelectTrigger>
            <SelectValue placeholder="Select procedure" />
          </SelectTrigger>
          <SelectContent>
            {libraryItems
              .slice()
              .sort((a, b) => a.localeCompare(b))
              .map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Dialog open={isAddProcedureDialogOpen} onOpenChange={setIsAddProcedureDialogOpen}>
          <Button type="button" variant="outline" onClick={() => setIsAddProcedureDialogOpen(true)}>
            Add New Surgical Procedure
          </Button>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Add New Surgical Procedure</DialogTitle>
              <DialogDescription>
                Enter the complete procedure name and save it for future referrals.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              autoFocus
              rows={8}
              value={newProcedure}
              onChange={(e) => setNewProcedure(e.target.value)}
              placeholder="ENTER SURGICAL PROCEDURE"
            />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                onClick={() => {
                  addNewProcedureToLibrary();
                  setIsAddProcedureDialogOpen(false);
                }}
              >
                Save Procedure
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={addProcedureToDraft}>
          Add
        </Button>
      </div>

      <div className="space-y-2">
        {value.length === 0 ? (
          <p className="text-xs text-muted-foreground">No surgical procedure entries yet.</p>
        ) : (
          value.map((entry) => (
            <div key={entry.id} className="rounded-xl bg-muted/40 p-2 text-xs">
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="font-medium text-foreground">{entry.procedure}</p>
                <div className="flex items-center gap-2">
                  {editingEntryId === entry.id ? (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={saveEntryEdit}
                    >
                      Save
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => startEditEntry(entry)}
                    >
                      Edit
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => removeProcedureEntry(entry.id)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
              {editingEntryId === entry.id ? (
                <Textarea
                  rows={3}
                  value={editingFinding}
                  onChange={(e) => setEditingFinding(e.target.value)}
                  placeholder="Write unusual finding or surgeon note"
                />
              ) : (
                <p className="text-muted-foreground">
                  {entry.finding.trim() || "No finding note added."}
                </p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function InvestigationEditor({
  value,
  onChange,
}: {
  value: InvestigationRecord[];
  onChange: (next: InvestigationRecord[]) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [testId, setTestId] = useState(INVESTIGATION_TEST_LIBRARY[0]?.id ?? "");
  const [resultsByParameter, setResultsByParameter] = useState<Record<string, string>>({});
  const [queuedInvestigations, setQueuedInvestigations] = useState<InvestigationRecord[]>([]);
  const [customLibrary, setCustomLibrary] = useState<InvestigationTestTemplate[]>([]);
  const [isCustomDialogOpen, setIsCustomDialogOpen] = useState(false);
  const [customTestName, setCustomTestName] = useState("");
  const [customParamName, setCustomParamName] = useState("");
  const [customParamUnit, setCustomParamUnit] = useState("");
  const [customParamRange, setCustomParamRange] = useState("");
  const [customParameters, setCustomParameters] = useState<
    Array<{ name: string; unit: string; normalRange: string }>
  >([]);

  const labTestNames = useQuery({
    queryKey: ["lab-investigation-test-names"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("lab_orders")
        .select("test_name, category")
        .in("category", ["pathology", "radiology", "cardiology"])
        .order("test_name", { ascending: true })
        .limit(2000);

      if (error) throw error;
      const rows = (data ?? []) as Array<{ test_name: string | null; category: string }>;
      return rows.map((item) => item.test_name?.trim() ?? "").filter((name) => name.length > 0);
    },
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(INVESTIGATION_CUSTOM_LIBRARY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as InvestigationTestTemplate[];
      if (!Array.isArray(parsed)) return;
      setCustomLibrary(
        parsed
          .filter((item) => item && typeof item.name === "string")
          .map((item, index) => ({
            id: item.id || `custom_${index}`,
            name: item.name,
            parameters: Array.isArray(item.parameters)
              ? item.parameters.map((parameter, pIndex) => ({
                  id: parameter.id || `${item.id || "custom"}_${pIndex}`,
                  name: parameter.name || "Result",
                  ...(parameter.unit ? { unit: parameter.unit } : {}),
                  ...(parameter.normalRange ? { normalRange: parameter.normalRange } : {}),
                }))
              : [],
          })),
      );
    } catch {
      setCustomLibrary([]);
    }
  }, []);

  const labLibrary = useMemo<InvestigationTestTemplate[]>(() => {
    return Array.from(new Set(labTestNames.data ?? [])).map((testName) => ({
      id: toInvestigationId("lab", testName),
      name: testName,
      parameters: [],
    }));
  }, [labTestNames.data]);

  const investigationLibrary = useMemo<InvestigationTestTemplate[]>(() => {
    const merged = [...INVESTIGATION_TEST_LIBRARY, ...labLibrary, ...customLibrary];
    const uniqueByName = new Map<string, InvestigationTestTemplate>();
    merged.forEach((item) => {
      const key = item.name.trim().toLowerCase();
      if (!key) return;
      if (!uniqueByName.has(key)) uniqueByName.set(key, item);
    });
    return Array.from(uniqueByName.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [labLibrary, customLibrary]);

  useEffect(() => {
    const firstTest = investigationLibrary[0];
    if (!firstTest) {
      setTestId("");
      return;
    }
    if (!investigationLibrary.some((item) => item.id === testId)) {
      setTestId(firstTest.id);
    }
  }, [investigationLibrary, testId]);

  const selectedTest = useMemo<InvestigationTestTemplate | undefined>(
    () => investigationLibrary.find((item) => item.id === testId),
    [testId, investigationLibrary],
  );

  useEffect(() => {
    if (!selectedTest) {
      setResultsByParameter({});
      return;
    }

    const next: Record<string, string> = {};
    selectedTest.parameters.forEach((parameter) => {
      next[parameter.id] = "";
    });
    setResultsByParameter(next);
  }, [selectedTest]);

  const buildInvestigationRecord = (): InvestigationRecord | null => {
    if (!selectedTest) return null;
    return {
      id: createId(),
      testId: selectedTest.id,
      testName: selectedTest.name,
      reportAttached: false,
      parameters: selectedTest.parameters.map((parameter) => ({
        ...parameter,
        result: (resultsByParameter[parameter.id] ?? "").trim().toUpperCase(),
      })),
    };
  };

  const addInvestigationToQueue = () => {
    const nextRecord = buildInvestigationRecord();
    if (!nextRecord) return;

    setQueuedInvestigations((prev) => [...prev, nextRecord]);

    if (selectedTest) {
      const next: Record<string, string> = {};
      selectedTest.parameters.forEach((parameter) => {
        next[parameter.id] = "";
      });
      setResultsByParameter(next);
    }
  };

  const saveAllInvestigations = () => {
    const nextRecord = buildInvestigationRecord();
    const nextQueue = nextRecord ? [...queuedInvestigations, nextRecord] : queuedInvestigations;
    if (nextQueue.length === 0) return;

    onChange([...value, ...nextQueue]);
    setQueuedInvestigations([]);
    setIsOpen(false);
  };

  const closeDialog = () => {
    setIsOpen(false);
    setQueuedInvestigations([]);
  };

  const addCustomParameter = () => {
    const name = customParamName.trim();
    if (!name) return;
    setCustomParameters((prev) => [
      ...prev,
      { name, unit: customParamUnit.trim(), normalRange: customParamRange.trim() },
    ]);
    setCustomParamName("");
    setCustomParamUnit("");
    setCustomParamRange("");
  };

  const removeCustomParameter = (index: number) => {
    setCustomParameters((prev) => prev.filter((_, i) => i !== index));
  };

  const saveCustomTest = () => {
    const name = customTestName.trim();
    if (name.length < 2) {
      toast.error("Enter a valid test name");
      return;
    }

    const existing = investigationLibrary.find(
      (item) => item.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      setTestId(existing.id);
      setIsCustomDialogOpen(false);
      toast.success("Test already exists and is now selected");
      return;
    }

    const test: InvestigationTestTemplate = {
      id: `${toInvestigationId("custom", name)}_${Date.now().toString(36)}`,
      name,
      parameters:
        customParameters.length > 0
          ? customParameters.map((parameter, index) => ({
              id: `${toInvestigationId("p", parameter.name)}_${index}`,
              name: parameter.name,
              ...(parameter.unit ? { unit: parameter.unit } : {}),
              ...(parameter.normalRange ? { normalRange: parameter.normalRange } : {}),
            }))
          : [{ id: "result", name: "Result" }],
    };

    const nextLibrary = [...customLibrary, test];
    setCustomLibrary(nextLibrary);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(INVESTIGATION_CUSTOM_LIBRARY_KEY, JSON.stringify(nextLibrary));
    }

    setTestId(test.id);
    setCustomTestName("");
    setCustomParamName("");
    setCustomParamUnit("");
    setCustomParamRange("");
    setCustomParameters([]);
    setIsCustomDialogOpen(false);
    toast.success("New investigation test added for future use");
  };

  const removeInvestigation = (id: string) => {
    onChange(value.filter((item) => item.id !== id));
  };

  const addAllReportsAttached = () => {
    const alreadyAdded = value.some((item) => item.testId === ALL_REPORTS_ATTACHED_TEST_ID);
    if (alreadyAdded) {
      toast.success("All reports attached is already added");
      return;
    }

    onChange([
      ...value,
      {
        id: createId(),
        testId: ALL_REPORTS_ATTACHED_TEST_ID,
        testName: ALL_REPORTS_ATTACHED_LABEL,
        reportAttached: true,
        parameters: [],
      },
    ]);
    toast.success("All reports attached added");
  };

  return (
    <div className="space-y-2 rounded-2xl border border-border/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Investigations</p>
        <Badge variant="secondary">{value.length} added</Badge>
      </div>

      <p className="text-xs text-muted-foreground">
        Library includes built-in tests, Bhagwati Pathology Nexus tests, and your saved custom
        tests.
      </p>

      <Button type="button" variant="outline" onClick={addAllReportsAttached}>
        All Reports Attached
      </Button>

      <Dialog open={isCustomDialogOpen} onOpenChange={setIsCustomDialogOpen}>
        <Button type="button" variant="outline" onClick={() => setIsCustomDialogOpen(true)}>
          List a New Test
        </Button>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>List a New Test</DialogTitle>
            <DialogDescription>
              Add a test that is missing from the list. It will be saved for future use.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="custom-test-name">Test name</Label>
              <Input
                id="custom-test-name"
                value={customTestName}
                onChange={(e) => setCustomTestName(e.target.value)}
                placeholder="Enter test name"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-border/70 p-3">
              <p className="text-xs font-medium text-muted-foreground">Optional parameters</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input
                  value={customParamName}
                  onChange={(e) => setCustomParamName(e.target.value)}
                  placeholder="Parameter name"
                />
                <Input
                  value={customParamUnit}
                  onChange={(e) => setCustomParamUnit(e.target.value)}
                  placeholder="Unit"
                />
                <Input
                  value={customParamRange}
                  onChange={(e) => setCustomParamRange(e.target.value)}
                  placeholder="Normal range"
                />
              </div>
              <Button type="button" variant="secondary" onClick={addCustomParameter}>
                Add Parameter
              </Button>

              {customParameters.length > 0 && (
                <div className="space-y-1 text-xs text-muted-foreground">
                  {customParameters.map((parameter, index) => (
                    <div
                      key={`${parameter.name}-${index}`}
                      className="flex items-center justify-between gap-2 rounded bg-muted/40 px-2 py-1"
                    >
                      <span>
                        {parameter.name}
                        {parameter.unit ? ` · ${parameter.unit}` : ""}
                        {parameter.normalRange ? ` · Normal: ${parameter.normalRange}` : ""}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        className="h-6 px-2 text-[10px]"
                        onClick={() => removeCustomParameter(index)}
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsCustomDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={saveCustomTest}>
              Save Test
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <Button type="button" variant="secondary" onClick={() => setIsOpen(true)}>
          Add Investigation
        </Button>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Investigation</DialogTitle>
            <DialogDescription>Select a test and feed each parameter result.</DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-2">
              <Label>Test</Label>
              <Select value={testId} onValueChange={setTestId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select investigation" />
                </SelectTrigger>
                <SelectContent>
                  {investigationLibrary.map((test) => (
                    <SelectItem key={test.id} value={test.id}>
                      {test.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {queuedInvestigations.length > 0 && (
              <div className="space-y-2 rounded-xl border border-border/70 p-3">
                <p className="text-xs font-medium text-muted-foreground">
                  Queued tests ({queuedInvestigations.length})
                </p>
                <div className="space-y-1 text-xs text-muted-foreground">
                  {queuedInvestigations.map((item) => (
                    <p key={item.id}>{item.testName}</p>
                  ))}
                </div>
              </div>
            )}

            {selectedTest && (
              <div className="space-y-2 rounded-xl border border-border/70 p-3">
                <p className="text-xs font-medium text-muted-foreground">Parameters</p>
                <div className="space-y-2">
                  {selectedTest.parameters.map((parameter) => (
                    <div key={parameter.id} className="grid gap-2 sm:grid-cols-3">
                      <div className="text-xs text-foreground">{parameter.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {parameter.normalRange ? `Normal: ${parameter.normalRange}` : "Normal: -"}
                        {parameter.unit ? ` · Unit: ${parameter.unit}` : ""}
                      </div>
                      <Input
                        value={resultsByParameter[parameter.id] ?? ""}
                        onChange={(e) =>
                          setResultsByParameter((prev) => ({
                            ...prev,
                            [parameter.id]: e.target.value,
                          }))
                        }
                        placeholder="Enter result"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDialog}>
              Cancel
            </Button>
            <Button type="button" variant="secondary" onClick={addInvestigationToQueue}>
              Add Test
            </Button>
            <Button type="button" onClick={saveAllInvestigations}>
              Save All Investigations
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="space-y-2">
        {value.length === 0 ? (
          <p className="text-xs text-muted-foreground">No investigations added yet.</p>
        ) : (
          value.map((investigation) => (
            <div key={investigation.id} className="rounded-xl bg-muted/40 p-2 text-xs">
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="font-medium text-foreground">{investigation.testName}</p>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => removeInvestigation(investigation.id)}
                >
                  Delete
                </Button>
              </div>
              {investigation.testId === ALL_REPORTS_ATTACHED_TEST_ID ? (
                <p className="mb-1 text-xs text-muted-foreground">
                  This will print as: ALL REPORTS ATTACHED
                </p>
              ) : null}
              <div className="space-y-1 text-muted-foreground">
                {investigation.parameters
                  .filter((parameter) => parameter.result.trim().length > 0)
                  .map((parameter) => (
                    <p key={parameter.id}>
                      {parameter.name}: {parameter.result}
                      {parameter.unit ? ` ${parameter.unit}` : ""}
                    </p>
                  ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SmartMultiPicker({
  title,
  allItems,
  value,
  onChange,
  persistKey,
  addLabel,
  disabled = false,
}: {
  title: string;
  allItems: string[];
  value: string[];
  onChange: (next: string[]) => void;
  persistKey?: string;
  addLabel?: string;
  disabled?: boolean;
}) {
  const [selectedItem, setSelectedItem] = useState("");
  const [customItem, setCustomItem] = useState("");
  const [storedItems, setStoredItems] = useState<string[]>([]);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  useEffect(() => {
    if (!persistKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(persistKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed)) setStoredItems(parsed);
    } catch {
      setStoredItems([]);
    }
  }, [persistKey]);

  const mergedItems = useMemo(
    () => Array.from(new Set([...allItems, ...storedItems])).sort((a, b) => a.localeCompare(b)),
    [allItems, storedItems],
  );

  const toggle = (item: string) => {
    const normalizedItem = toUpper(item);
    const normalizedValue = value.map(toUpper);
    if (normalizedValue.includes(normalizedItem)) {
      onChange(normalizedValue.filter((v) => v !== normalizedItem));
      return;
    }
    onChange([...normalizedValue, normalizedItem]);
  };

  const addSelectedItem = () => {
    if (!selectedItem) return;
    toggle(selectedItem);
    setSelectedItem("");
  };

  const addCustomItem = () => {
    const next = toUpper(normalizeDetail(customItem.trim()));
    if (!next) return;
    if (!value.map(toUpper).includes(next)) onChange([...value.map(toUpper), next]);

    if (persistKey && typeof window !== "undefined") {
      const nextStored = Array.from(new Set([...storedItems, next]));
      setStoredItems(nextStored);
      window.localStorage.setItem(persistKey, JSON.stringify(nextStored));
    }

    setCustomItem("");
  };

  const deleteCustomDiagnosis = (item: string) => {
    if (!persistKey || typeof window === "undefined") return;

    const nextStored = storedItems.filter((entry) => entry !== item);
    setStoredItems(nextStored);
    window.localStorage.setItem(persistKey, JSON.stringify(nextStored));

    if (value.includes(item)) {
      onChange(value.filter((entry) => entry !== item));
    }
  };

  return (
    <div className="space-y-2 rounded-2xl border border-border/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        <Badge variant="secondary">{value.length} selected</Badge>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <Select value={selectedItem} onValueChange={setSelectedItem} disabled={disabled}>
          <SelectTrigger>
            <SelectValue placeholder={`Select ${title.toLowerCase()}`} />
          </SelectTrigger>
          <SelectContent>
            {mergedItems.map((item) => (
              <SelectItem key={item} value={item}>
                {toUpper(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="secondary"
          onClick={addSelectedItem}
          disabled={disabled || !selectedItem}
        >
          Add
        </Button>
      </div>
      {addLabel && (
        <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" disabled={disabled}>
              Add New {title}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add New {title}</DialogTitle>
              <DialogDescription>Save an option for use in future referrals.</DialogDescription>
            </DialogHeader>
            <Textarea
              autoFocus
              rows={4}
              value={customItem}
              onChange={(e) => setCustomItem(e.target.value)}
              placeholder={`ENTER ${title.toUpperCase()}`}
            />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                onClick={() => {
                  addCustomItem();
                  setIsAddDialogOpen(false);
                }}
                disabled={!customItem.trim()}
              >
                Save and Add
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((item) => (
            <Badge
              key={item}
              variant="outline"
              className={disabled ? "" : "cursor-pointer"}
              onClick={() => !disabled && toggle(item)}
            >
              {item}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

export function Tick({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label className="inline-flex items-center gap-1">
      <Checkbox checked={checked} onCheckedChange={(value) => onCheckedChange(Boolean(value))} />
      <span>{label}</span>
    </label>
  );
}

export function PatientInfoBanner({
  name,
  age,
  gender,
  admissionDate,
  dischargeDate,
  ward,
  bedNumber,
  doctors,
}: {
  name: string;
  age: string;
  gender: string;
  admissionDate: string;
  dischargeDate: string;
  ward?: string;
  bedNumber?: string;
  doctors: DoctorProfile[];
}) {
  const wardBedLabel = [ward?.trim(), bedNumber?.trim()].filter(Boolean).join(" · ");
  return (
    <div className="neo-inset rounded-2xl p-3 text-xs text-muted-foreground">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
        <ShieldAlert className="size-4 text-primary" /> PATIENT DETAILS
      </p>
      <div className="grid gap-1 sm:grid-cols-2">
        <p>
          PATIENT NAME: <span className="font-medium text-foreground">{name}</span>
        </p>
        <p>
          AGE/SEX:{" "}
          <span className="font-medium text-foreground">
            {age} / {gender}
          </span>
        </p>
        <p>
          ADMISSION DATE:{" "}
          <span className="font-medium text-foreground">{formatDateDMY(admissionDate) || "-"}</span>
        </p>
        <p>
          DISCHARGE DATE:{" "}
          <span className="font-medium text-foreground">{formatDateDMY(dischargeDate) || "-"}</span>
        </p>
        {wardBedLabel ? (
          <p>
            WARD / BED:{" "}
            <span className="font-medium text-foreground">{wardBedLabel.toUpperCase()}</span>
          </p>
        ) : null}
      </div>
      <p className="mt-1">
        DOCTORS:{" "}
        <span className="font-medium text-foreground">
          {doctors.length > 0 ? doctors.map(doctorDisplayName).join("; ") : "-"}
        </span>
      </p>
    </div>
  );
}

export function DoctorPicker({
  value,
  onChange,
}: {
  value: DoctorProfile[];
  onChange: (doctors: DoctorProfile[]) => void;
}) {
  const [directory, setDirectory] = useState<DoctorProfile[]>([DEFAULT_DOCTOR_PROFILE]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [degree, setDegree] = useState("");
  const [details, setDetails] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const parsed = JSON.parse(window.localStorage.getItem(DOCTOR_LIBRARY_KEY) || "null") as
        DoctorProfile[] | null;
      if (Array.isArray(parsed) && parsed.length > 0) {
        setDirectory(
          parsed
            .filter((doctor) => doctor?.id && doctor?.name)
            .map((doctor) =>
              doctor.id === DEFAULT_DOCTOR_PROFILE.id ||
              doctor.name.toUpperCase().includes("SUSHIL KR PANDEY")
                ? DEFAULT_DOCTOR_PROFILE
                : doctor,
            ),
        );
      }
    } catch {
      // Ignore malformed local directory data.
    }
  }, []);

  const saveDirectory = (next: DoctorProfile[]) => {
    setDirectory(next);
    window.localStorage.setItem(DOCTOR_LIBRARY_KEY, JSON.stringify(next));
  };

  const addDoctor = () => {
    const nextDoctor: DoctorProfile = {
      id: createId(),
      name: toUpper(name.trim()),
      degree: toUpper(degree.trim()),
      details: toUpper(details.trim()),
    };
    if (!nextDoctor.name) {
      toast.error("Enter the doctor's name");
      return;
    }
    const nextDirectory = [
      nextDoctor,
      ...directory.filter((doctor) => doctorDisplayName(doctor) !== doctorDisplayName(nextDoctor)),
    ];
    saveDirectory(nextDirectory);
    onChange([...value, nextDoctor]);
    setName("");
    setDegree("");
    setDetails("");
    setIsDialogOpen(false);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label>Doctors / Surgeons</Label>
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Button type="button" variant="secondary" size="sm">
              <Plus className="size-4" /> Add doctor
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Doctor</DialogTitle>
              <DialogDescription>
                Save the doctor in the directory and add them to this patient record.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>Doctor name</Label>
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="DR FULL NAME"
                />
              </div>
              <div className="space-y-1">
                <Label>Degree</Label>
                <Input
                  value={degree}
                  onChange={(event) => setDegree(event.target.value)}
                  placeholder="MBBS, MS, MD"
                />
              </div>
              <div className="space-y-1">
                <Label>Role / speciality</Label>
                <Input
                  value={details}
                  onChange={(event) => setDetails(event.target.value)}
                  placeholder="CONSULTANT SURGEON"
                />
              </div>
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="button" onClick={addDoctor}>
                Save and add
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      <Select
        value=""
        onValueChange={(doctorId) => {
          const doctor = directory.find((item) => item.id === doctorId);
          if (doctor && !value.some((item) => item.id === doctor.id)) onChange([...value, doctor]);
        }}
      >
        <SelectTrigger>
          <SelectValue placeholder="SELECT A SAVED DOCTOR / SURGEON" />
        </SelectTrigger>
        <SelectContent>
          {directory
            .slice()
            .sort((a, b) => doctorDisplayName(a).localeCompare(doctorDisplayName(b)))
            .map((doctor) => (
              <SelectItem key={doctor.id} value={doctor.id}>
                {doctorDisplayName(doctor)}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      <div className="space-y-1">
        {value.map((doctor, index) => (
          <div
            key={doctor.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm"
          >
            <span>
              <span className="font-medium">{index === 0 ? "Treating: " : "Co-surgeon: "}</span>
              {doctorDisplayName(doctor)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(value.filter((item) => item.id !== doctor.id))}
            >
              Remove
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
