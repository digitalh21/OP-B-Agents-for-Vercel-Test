import { AgsLoader } from "@/components/ui/ags-loader";

/**
 * Console route transitions. Every page under (app) is a client-rendered panel behind a
 * server guard, so switching tabs/sidebar routes suspends briefly; this fills that gap with
 * the AGS mark instead of a white flash.
 */
export default function AppLoading() {
  return (
    <div className="flex min-h-[45dvh] w-full items-center justify-center">
      <AgsLoader size="md" label="Loading module" />
    </div>
  );
}
