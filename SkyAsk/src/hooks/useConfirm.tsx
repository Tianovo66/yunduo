import { useState, useCallback, createContext, useContext, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';

interface ConfirmOptions {
  title?: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'default' | 'destructive';
}

interface ConfirmContextType {
  confirm: (options?: ConfirmOptions) => Promise<boolean>;
  alert: (message: string, title?: string) => Promise<void>;
}

const ConfirmContext = createContext<ConfirmContextType | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{
    open: boolean;
    resolve: (value: boolean) => void;
    options: ConfirmOptions;
    isAlert: boolean;
  } | null>(null);

  const confirm = useCallback((options?: ConfirmOptions): Promise<boolean> => {
    return new Promise(resolve => {
      setState({ open: true, resolve, options: options || {}, isAlert: false });
    });
  }, []);

  const alert = useCallback((message: string, title?: string): Promise<void> => {
    return new Promise(resolve => {
      setState({
        open: true,
        resolve: () => { resolve(); },
        options: { title: title || '提示', description: message, cancelText: undefined },
        isAlert: true,
      });
    });
  }, []);

  const handleClose = (result: boolean) => {
    if (state) {
      state.resolve(result);
      setState(null);
    }
  };

  return (
    <ConfirmContext.Provider value={{ confirm, alert }}>
      {children}
      {state && (
        <AlertDialog open={state.open} onOpenChange={(open) => { if (!open) handleClose(false); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{state.options.title || '确认'}</AlertDialogTitle>
              <AlertDialogDescription>{state.options.description || '确定执行此操作？'}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              {!state.isAlert && (
                <AlertDialogCancel onClick={() => handleClose(false)}>
                  {state.options.cancelText || '取消'}
                </AlertDialogCancel>
              )}
              <AlertDialogAction
                onClick={() => handleClose(!state.isAlert)}
                className={state.options.variant === 'destructive' ? 'bg-red-600 hover:bg-red-700' : ''}
              >
                {state.isAlert ? '知道了' : state.options.confirmText || '确定'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmContextType {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider');
  return ctx;
}
