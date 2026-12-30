import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAdmin } from "@/contexts/AdminContext";
import { useToast } from "@/hooks/use-toast";

// Admin Components
import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminOverview from "@/components/admin/AdminOverview";
import UserManagement from "@/components/admin/UserManagement";
import RoleManagement from "@/components/admin/RoleManagement";
import AuditLogs from "@/components/admin/AuditLogs";
import SystemConfig from "@/components/admin/SystemConfig";
import DatabaseViewer from "@/components/admin/DatabaseViewer";
import SystemHealth from "@/components/admin/SystemHealth";
import AssetMappings from "@/components/admin/AssetMappings";
import AgentUpdates from "@/components/admin/AgentUpdates";
import AdminPlans from "@/components/admin/AdminPlans";

const AdminPanel = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isAdminAuthenticated, isAdminLoading } = useAdmin();
  const { toast } = useToast();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  
  const currentTab = searchParams.get('tab') || 'dashboard';

  // Redirect if not admin
  useEffect(() => {
    if (!isAdminLoading && !isAdminAuthenticated) {
      toast({
        title: "Access Denied",
        description: "You must be an admin to access this page.",
        variant: "destructive"
      });
      navigate('/admin');
    }
  }, [isAdminAuthenticated, isAdminLoading, navigate, toast]);

  if (isAdminLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent"></div>
      </div>
    );
  }

  if (!isAdminAuthenticated) {
    return null;
  }

  const renderContent = () => {
    switch (currentTab) {
      case 'users':
        return <UserManagement />;
      case 'roles':
        return <RoleManagement />;
      case 'audit':
        return <AuditLogs />;
      case 'config':
        return <SystemConfig />;
      case 'database':
        return <DatabaseViewer />;
      case 'health':
        return <SystemHealth />;
      case 'mappings':
        return <AssetMappings />;
      case 'agent-updates':
        return <AgentUpdates />;
      case 'plans':
        return <AdminPlans />;
      default:
        return <AdminOverview />;
    }
  };

  return (
    <div className="min-h-screen bg-muted/30">
      {/* Sidebar */}
      <AdminSidebar 
        collapsed={sidebarCollapsed} 
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} 
        mobileOpen={mobileMenuOpen}
        onMobileOpenChange={setMobileMenuOpen}
      />

      {/* Phones: top bar with the menu button */}
      <header className="md:hidden sticky top-0 z-40 h-14 px-4 flex items-center gap-2 bg-card border-b border-border">
        <Button variant="ghost" size="icon" onClick={() => setMobileMenuOpen(true)} aria-label="Open admin menu">
          <Menu className="h-6 w-6" />
        </Button>
        <span className="font-display font-bold text-foreground">Admin</span>
      </header>
      
      {/* Main Content */}
      <main className={cn(
        "transition-all duration-300 min-h-screen",
        sidebarCollapsed ? "md:ml-16" : "md:ml-64"
      )}>
        <div className="p-4 md:p-8">
          <motion.div
            key={currentTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            {renderContent()}
          </motion.div>
        </div>
      </main>
    </div>
  );
};

export default AdminPanel;
