import DashboardLayout from "@/components/layout/DashboardLayout";
import { FixFirstCard } from "@/components/FixFirstCard";

const FixFirst = () => (
  <DashboardLayout>
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-foreground">Fix these first</h1>
        <p className="text-muted-foreground">
          Ranked by real attacks, not by severity alone: known exploited first, then a 10% or higher chance of being exploited in the next 30 days.
        </p>
      </div>
      <FixFirstCard />
    </div>
  </DashboardLayout>
);

export default FixFirst;
