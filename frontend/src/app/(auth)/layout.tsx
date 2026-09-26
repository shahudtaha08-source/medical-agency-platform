import { Pill } from "lucide-react";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex items-center justify-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center">
            <Pill size={16} className="text-primary-foreground" />
          </div>
          <span className="font-semibold text-lg">Shree Mayur Medical</span>
        </div>
        {children}
      </div>
    </div>
  );
}
