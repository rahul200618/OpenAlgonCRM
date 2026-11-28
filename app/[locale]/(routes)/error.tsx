"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function RoutesErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[ROUTES_ERROR_BOUNDARY]", error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <Card className="max-w-md w-full">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            Unable to load this view
          </CardTitle>
          <CardDescription>
            {error?.message && error.message !== "An error occurred in the Server Components render."
              ? error.message
              : "A server error occurred while loading data for this page."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error?.digest ? (
            <p className="text-xs text-muted-foreground font-mono">
              Error reference: {error.digest}
            </p>
          ) : null}
        </CardContent>
        <CardFooter className="flex gap-2">
          <Button onClick={reset}>Retry</Button>
          <Button variant="outline" asChild>
            <Link href="/">Back to Dashboard</Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
