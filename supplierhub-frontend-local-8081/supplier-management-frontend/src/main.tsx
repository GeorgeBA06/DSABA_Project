import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './analytics.css';
const element = document.getElementById('root');
if (!element) throw new Error('Не найден элемент приложения');
createRoot(element).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
