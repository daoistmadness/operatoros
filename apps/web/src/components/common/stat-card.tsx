import * as React from "react";
import { Card } from "@operatoros/ui/components/card";
import { cn } from "@/lib/utils";

interface StatCardProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  value: React.ReactNode;
  icon?: React.ReactNode;
  trend?: React.ReactNode;
  iconBgColor?: string;
}

export function StatCard({ title, value, icon, trend, iconBgColor, className, ...props }: StatCardProps) {
  return (
    <Card className={cn("flex flex-col justify-between p-4", className)} {...props}>
      <div className="flex items-start justify-between">
        {icon && (
          <div className={cn("rounded-md p-2", iconBgColor)}>
            {icon}
          </div>
        )}
      </div>
      <div className="mt-4">
        <div className="text-2xl font-semibold tabular-nums tracking-tight text-foreground">{value}</div>
        <p className="mt-1 text-sm font-medium text-muted-foreground">{title}</p>
      </div>
      {trend && (
        <div className="mt-4 flex items-center gap-2">
          <span className="text-sm font-medium text-slate-400">{trend}</span>
        </div>
      )}
    </Card>
  );
}
