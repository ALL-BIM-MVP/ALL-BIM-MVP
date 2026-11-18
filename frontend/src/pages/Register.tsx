// frontend/src/pages/Register.tsx
import { appAlert } from '../context/AppDialogProvider';
import React, { useEffect, useState, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import RegisterInvitedForm from '../components/auth/RegisterInvitedForm';
import fondo from '../assets/fondo.jpg';
import logo from '../assets/logo3.png';

export default function Register() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token');
  const { validateToken, loading } = useAuth();

  const [invitationData, setInvitationData] = useState<{ 
    email: string; 
    role_id: number; 
    role_name: string;
  } | null>(null);
  const [validating, setValidating] = useState(true);
  const hasValidated = useRef(false);

  useEffect(() => {
    if (hasValidated.current) return;
    
    if (!token) {
      console.log('[Register] No hay token en la URL');
      appAlert('No se encontró invitación válida');
      navigate('/login', { replace: true });
      hasValidated.current = true;
      setValidating(false);
      return;
    }

    setValidating(true);
    hasValidated.current = true;
    
    validateToken(token)
      .then((data) => {
        
        if (data?.email) {
          setInvitationData({
            email: data.email,
            role_id: data.role_id || 0,
            role_name: data.role_name || ''
          });
        } else {
          appAlert('Invitación inválida o expirada');
          navigate('/login', { replace: true });
        }
        setValidating(false);
      })
      .catch((error) => {
        appAlert('Invitación inválida o expirada');
        navigate('/login', { replace: true });
        setValidating(false);
      });
  }, [token, validateToken, navigate]);

  if (validating) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#0056b3] mx-auto"></div>
          <p className="mt-4 text-gray-600">Validando invitación...</p>
        </div>
      </div>
    );
  }

  if (!invitationData) {
    return null;
  }

  return (
    <div className="relative min-h-screen w-full flex items-center justify-end pr-[150px] p-4 font-sans"
      style={{
        backgroundImage: `url(${fondo})`,
        backgroundSize: 'cover',
        backgroundPosition: 'left top',
        backgroundRepeat: 'no-repeat',
      }}>
      <div className="relative z-10 w-full max-w-[440px] max-h-[95vh] overflow-y-auto bg-white/90 backdrop-blur-sm border border-gray-200 shadow-xl p-8 flex flex-col rounded-xl">
        <div className="mb-4 flex justify-center">
          <img src={logo} alt="Logo ALL-BIM" className="h-14 w-auto object-contain" />
        </div>
        <RegisterInvitedForm invitationData={invitationData} token={token!} />
      </div>
    </div>
  );
}