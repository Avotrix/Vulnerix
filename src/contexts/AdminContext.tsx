import { createContext, useContext, useState, ReactNode, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

interface AdminContextType {
  isAdminAuthenticated: boolean;
  isAdminLoading: boolean;
  /** Assets and Clients: admins, or everyone when the server owner opened the section. The database enforces it. null = not known yet. */
  canUseAssets: boolean | null;
  checkAdminStatus: () => Promise<boolean>;
}

const AdminContext = createContext<AdminContextType | undefined>(undefined);

export const AdminProvider = ({ children }: { children: ReactNode }) => {
  const { user, isAuthenticated } = useAuth();
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);
  // The account the values below are for (null = nobody signed in). Until it is the current one, the admin status is
  // not known: saying "not an admin" in between sent admins away from the page they had opened.
  const [checkedUser, setCheckedUser] = useState<string | null | undefined>(undefined);
  const isAdminLoading = checkedUser !== (user?.id ?? null);
  const [canUseAssets, setCanUseAssets] = useState<boolean | null>(null);

  // Check admin status from database when user changes
  useEffect(() => {
    const checkAdmin = async () => {
      if (!user || !isAuthenticated) {
        setIsAdminAuthenticated(false);
        setCanUseAssets(null);
        setCheckedUser(null);
        return;
      }

      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: assets } = await (supabase as any).rpc('can_use_assets');
        setCanUseAssets(assets === true);
        // Query the user_roles table to check if user is admin
        // Uses the is_admin() database function via RLS
        const { data, error } = await supabase
          .from('user_roles')
          .select('role')
          .eq('user_id', user.id)
          .eq('role', 'admin')
          .maybeSingle();

        if (error) {
          console.error('Error checking admin status:', error);
          setIsAdminAuthenticated(false);
        } else {
          setIsAdminAuthenticated(!!data);
        }
      } catch (err) {
        console.error('Admin check failed:', err);
        setIsAdminAuthenticated(false);
      } finally {
        setCheckedUser(user.id);
      }
    };

    checkAdmin();
  }, [user, isAuthenticated]);

  const checkAdminStatus = async (): Promise<boolean> => {
    if (!user) return false;
    
    try {
      const { data, error } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id)
        .eq('role', 'admin')
        .maybeSingle();

      if (error) {
        console.error('Error checking admin status:', error);
        return false;
      }

      const isAdmin = !!data;
      setIsAdminAuthenticated(isAdmin);
      return isAdmin;
    } catch (err) {
      console.error('Admin check failed:', err);
      return false;
    }
  };

  return (
    <AdminContext.Provider value={{
      isAdminAuthenticated,
      isAdminLoading,
      canUseAssets,
      checkAdminStatus
    }}>
      {children}
    </AdminContext.Provider>
  );
};

export const useAdmin = () => {
  const context = useContext(AdminContext);
  if (context === undefined) {
    throw new Error('useAdmin must be used within an AdminProvider');
  }
  return context;
};
