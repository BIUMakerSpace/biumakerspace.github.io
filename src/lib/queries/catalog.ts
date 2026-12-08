import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { unwrap } from "@/lib/errors";
import { queryKeys } from "./keys";

/** Catalog items visible to the public (archived items are hidden). */
export function useCatalogItems() {
  return useQuery({
    queryKey: queryKeys.catalogItems,
    queryFn: async () =>
      unwrap(
        await supabase.from("catalog_items").select("*").is("archived_at", null).order("name"),
        [],
      ),
  });
}
