import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

// Set by install.py from LOGIN_EMAIL_CODE in the Supabase .env: every login then also needs a 6-digit code sent by email.
const LOGIN_EMAIL_CODE = import.meta.env.VITE_LOGIN_EMAIL_CODE === 'true';

// Mails the owner of the account about this sign-in. Not awaited: if it fails, the scheduler sends the mail within minutes.
const announceSignIn = () => { supabase.functions.invoke('login-alert', { body: {} }).catch(() => undefined); };

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string; needsCode?: boolean }>;
  verifyLoginCode: (email: string, code: string) => Promise<{ success: boolean; error?: string }>;
  register: (email: string, password: string, name: string, organization: string) => Promise<{ success: boolean; error?: string; needsCode?: boolean }>;
  verifySignupCode: (email: string, code: string, organization: string) => Promise<{ success: boolean; error?: string }>;
  resendSignupCode: (email: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ success: boolean; error?: string }>;
  updatePassword: (newPassword: string) => Promise<{ success: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Set up auth state listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'SIGNED_OUT') {
          setSession(null);
          setUser(null);
          return;
        }
        setSession(session);
        setUser(session?.user ?? null);
        
        // Create user_settings on sign up if needed
        if (event === 'SIGNED_IN' && session?.user) {
          setTimeout(() => {
            createUserSettingsIfNeeded(session.user);
          }, 0);
        }
      }
    );

    // THEN check for existing session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      setIsLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const createUserSettingsIfNeeded = async (user: User) => {
    // Check if user settings already exist
    const { data: existingSettings } = await supabase
      .from('user_settings')
      .select('id')
      .eq('email_id', user.email)
      .maybeSingle();

    if (!existingSettings && user.email) {
      // Create user settings
      const metadata = user.user_metadata || {};
      await supabase.from('user_settings').insert({
        email_id: user.email,
        org_name: metadata.organization || 'Default Organization',
        user_id: user.id,
        notification_level: 'all'
      });
    }
  };

  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string; needsCode?: boolean }> => {
    try {
      if (LOGIN_EMAIL_CODE) {
        // login-otp checks the password on the server and mails the code.
        const { data, error } = await supabase.functions.invoke('login-otp', { body: { email, password } });
        if (error) return { success: false, error: 'Login failed. Please try again.' };
        if (data?.error) return { success: false, error: data.error };
        if (data?.otp) return { success: true, needsCode: true };
        if (data?.session?.access_token && data?.session?.refresh_token) {
          // Emergency admin login while the mail service is down.
          const { error: sessionError } = await supabase.auth.setSession(data.session);
          if (sessionError) return { success: false, error: sessionError.message };
          announceSignIn();
          return { success: true };
        }
        return { success: false, error: 'Login failed. Please try again.' };
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password
      });

      if (error) {
        return { success: false, error: error.message };
      }

      announceSignIn();
      return { success: true };
    } catch (error) {
      return { success: false, error: 'An unexpected error occurred' };
    }
  };

  const verifyLoginCode = async (email: string, code: string): Promise<{ success: boolean; error?: string }> => {
    const { data, error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: 'email' });
    if (error || !data.session) {
      return { success: false, error: 'The code is wrong or has expired. Request a new code.' };
    }
    announceSignIn();
    return { success: true };
  };

  const register = async (
    email: string,
    password: string,
    name: string,
    organization: string
  ): Promise<{ success: boolean; error?: string; needsCode?: boolean }> => {
    try {
      const redirectUrl = `${window.location.origin}/`;
      
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: redirectUrl,
          data: {
            name,
            organization
          }
        }
      });

      if (error) {
        const closed = /signups? not allowed|signup is disabled/i.test(error.message);
        return { success: false, error: closed ? 'New accounts are not open yet. The administrator must set up email first.' : error.message };
      }

      // Email must be verified with the 6-digit code first (no session yet).
      if (!data.session) {
        return { success: true, needsCode: true };
      }
      if (data.user) {
        // Create user settings
        await supabase.from('user_settings').insert({
          email_id: email,
          org_name: organization,
          user_id: data.user.id,
          notification_level: 'all'
        });
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: 'An unexpected error occurred' };
    }
  };

  const verifySignupCode = async (email: string, code: string, organization: string): Promise<{ success: boolean; error?: string }> => {
    const { data, error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: 'signup' });
    if (error || !data.user) {
      return { success: false, error: 'The code is wrong or has expired. Request a new code.' };
    }
    announceSignIn();
    await supabase.from('user_settings').insert({
      email_id: email,
      org_name: organization,
      user_id: data.user.id,
      notification_level: 'all'
    });
    return { success: true };
  };
  const resendSignupCode = async (email: string): Promise<{ success: boolean; error?: string }> => {
    const { error } = await supabase.auth.resend({ type: 'signup', email });
    return error ? { success: false, error: error.message } : { success: true };
  };
  const logout = async () => {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) console.error('Logout error:', error);
    setUser(null);
    setSession(null);
  };

  const resetPassword = async (email: string): Promise<{ success: boolean; error?: string }> => {
    try {
      // Never tell whether an account exists; the same message is shown either way.
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: 'An unexpected error occurred' };
    }
  };

  const updatePassword = async (newPassword: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: 'An unexpected error occurred' };
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        isAuthenticated: !!session,
        isLoading,
        login,
        verifyLoginCode,
        register,
        logout,
        resetPassword,
      verifySignupCode,
      resendSignupCode,
        updatePassword
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
