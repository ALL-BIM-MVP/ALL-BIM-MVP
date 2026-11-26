// frontend/src/components/LoginForm.tsx
import { appAlert } from '../../context/AppDialogProvider';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { confirmPasswordReset, requestPasswordResetCode } from '../../services/auth.service';

type RecoveryStep = 'email' | 'code';

export default function LoginForm() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [formData, setFormData] = useState({ email: '', password: '' });
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryStep, setRecoveryStep] = useState<RecoveryStep | null>(null);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoverySuccess, setRecoverySuccess] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((remaining) => remaining - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await login(formData.email, formData.password);
      navigate('/dashboard/projects');
    } catch (error: any) {
      appAlert(error.message ?? 'Correo o contraseña incorrectos');
    } finally {
      setLoading(false);
    }
  };

  const openRecovery = () => {
    setRecoveryEmail(formData.email.trim());
    setRecoveryStep('email');
    setRecoveryError(null);
    setRecoverySuccess(null);
  };

  const handleRequestCode = async (e?: React.FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    setRecoveryLoading(true);
    setRecoveryError(null);
    try {
      await requestPasswordResetCode(recoveryEmail.trim());
      setRecoveryStep('code');
      setResendCooldown(60);
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : 'No se pudo solicitar el código.');
    } finally {
      setRecoveryLoading(false);
    }
  };

  const handleConfirmRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmNewPassword) {
      setRecoveryError('Las contraseñas no coinciden.');
      return;
    }

    setRecoveryLoading(true);
    setRecoveryError(null);
    try {
      const result = await confirmPasswordReset({
        email: recoveryEmail.trim(),
        code: recoveryCode,
        new_password: newPassword,
      });
      setRecoveryStep(null);
      setRecoveryCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setRecoverySuccess(result.message);
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setRecoveryLoading(false);
    }
  };

  const returnToLogin = () => {
    setRecoveryStep(null);
    setRecoveryError(null);
    setRecoveryCode('');
    setNewPassword('');
    setConfirmNewPassword('');
  };

  if (recoveryStep) {
    return (
      <>
        <h2 className="text-2xl font-bold text-black mb-1 text-center">
          {recoveryStep === 'email' ? 'Recuperar contraseña' : 'Verificar código'}
        </h2>
        <p className="text-sm text-gray-600 mb-6 text-center">
          {recoveryStep === 'email'
            ? 'Te enviaremos un código al correo asociado a tu cuenta.'
            : `Si el correo está asociado a una cuenta, recibirás un código en ${recoveryEmail}.`}
        </p>

        {recoveryStep === 'email' ? (
          <form className="space-y-4" onSubmit={handleRequestCode}>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Correo electrónico</label>
              <input
                type="email"
                value={recoveryEmail}
                onChange={(e) => setRecoveryEmail(e.target.value)}
                autoComplete="email"
                required
                maxLength={256}
                className="w-full bg-white border border-gray-300 p-2 text-sm focus:outline-none focus:border-[#0056b3] rounded-lg"
              />
            </div>
            {recoveryError && <p className="text-sm text-red-600" role="alert">{recoveryError}</p>}
            <button
              type="submit"
              disabled={recoveryLoading}
              className="w-full bg-[#0056b3] text-white h-10 rounded-lg font-semibold disabled:opacity-50"
            >
              {recoveryLoading ? 'ENVIANDO...' : 'ENVIAR CÓDIGO'}
            </button>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={handleConfirmRecovery}>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Código de verificación</label>
              <input
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                className="w-full bg-white border border-gray-300 p-2 text-sm tracking-widest focus:outline-none focus:border-[#0056b3] rounded-lg"
              />
              <p className="mt-1 text-xs text-gray-500">Tienes hasta 3 intentos. El código vence en 10 minutos.</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Nueva contraseña</label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
                className="w-full bg-white border border-gray-300 p-2 text-sm focus:outline-none focus:border-[#0056b3] rounded-lg"
              />
              <p className="mt-1 text-xs text-gray-500">Usa al menos 8 caracteres.</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Confirmar nueva contraseña</label>
              <input
                type="password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
                className="w-full bg-white border border-gray-300 p-2 text-sm focus:outline-none focus:border-[#0056b3] rounded-lg"
              />
            </div>
            {recoveryError && <p className="text-sm text-red-600" role="alert">{recoveryError}</p>}
            <button
              type="submit"
              disabled={recoveryLoading}
              className="w-full bg-[#0056b3] text-white h-10 rounded-lg font-semibold disabled:opacity-50"
            >
              {recoveryLoading ? 'ACTUALIZANDO...' : 'ACTUALIZAR CONTRASEÑA'}
            </button>
            <button
              type="button"
              onClick={() => handleRequestCode()}
              disabled={recoveryLoading || resendCooldown > 0}
              className="w-full text-sm text-[#0056b3] hover:underline disabled:text-gray-400 disabled:no-underline"
            >
              {resendCooldown > 0 ? `Solicitar otro código en ${resendCooldown} s` : 'Reenviar código'}
            </button>
          </form>
        )}

        <button
          type="button"
          onClick={returnToLogin}
          className="w-full mt-4 text-sm text-[#0056b3] hover:underline"
        >
          Volver al inicio de sesión
        </button>
      </>
    );
  }

  return (
    <>
      <h2 className="text-2xl font-bold text-black mb-1 text-center">Iniciar sesión</h2>
      <p className="text-sm text-gray-600 mb-8 text-center">Ingresa tus credenciales</p>
      {recoverySuccess && (
        <p className="mb-4 text-sm text-emerald-700 text-center" role="status">{recoverySuccess}</p>
      )}

      <form className="space-y-5" onSubmit={handleSubmit}>
        <div>
          <label className="block text-[18px] font-sans text-gray-700 mb-1.5">
            Correo electrónico
          </label>
          <input
            name="email"       
            type="email"
            value={formData.email} 
            onChange={handleChange}
            className="w-full bg-white border border-gray-300 p-2 text-sm focus:outline-none focus:border-[#0056b3] transition-colors rounded-lg"
            required
          />
        </div>

        <div>
          <label className="block text-[18px] font-sans text-gray-700 mb-1.5">
            Contraseña
          </label>
          <div className="relative">
            <input
              name="password"           
              type={showPassword ? "text" : "password"}
              value={formData.password} 
              onChange={handleChange}
              className="w-full bg-white border border-gray-300 p-2 text-sm focus:outline-none focus:border-[#0056b3] transition-colors rounded-lg pr-10"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-500 hover:text-gray-700"
            >
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full bg-[#0056b3] text-white font-sans h-10 hover:bg-[#004494] transition-colors mt-2 rounded-lg font-semibold disabled:opacity-50"
        >
          {loading ? 'CARGANDO...' : 'INICIAR SESIÓN'}
        </button>
      </form>
      <button
        type="button"
        onClick={openRecovery}
        className="mt-4 self-center text-sm font-medium text-[#0056b3] hover:underline"
      >
        ¿Olvidaste tu contraseña?
      </button>
    </>
  );
}