// clinical domain: typed table accessors. UI code reaches the database only through
// src/domains/*/api (enforced by eslint no-restricted-imports + a unit test).
// Each accessor returns the same query builder as `supabase.from(table)`, so
// cloud and offline behaviour are unchanged; named queries move here over time.
import { supabase } from "@/integrations/supabase/client";

export const appointmentsTable = () => supabase.from("appointments");
export const rxTemplatesTable = () => supabase.from("rx_templates");
export const rxFavouriteMedicinesTable = () => supabase.from("rx_favourite_medicines");
