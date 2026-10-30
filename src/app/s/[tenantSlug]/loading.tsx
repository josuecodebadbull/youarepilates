import { ReformerLoader } from "@/components/ui/ReformerLoader";

/** Shown by Next.js while this section's next screen loads. */
export default function Loading() {
  return <ReformerLoader overlay size="lg" label="Cargando" />;
}
