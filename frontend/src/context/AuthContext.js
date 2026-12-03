import React, { createContext, useState } from "react";
import { safeParse } from "../utils/format";

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [userInfo, setUserInfo] = useState(() => safeParse(localStorage.getItem("userInfo"), null));

  const login = (data) => {
    localStorage.setItem("userInfo", JSON.stringify(data));
    setUserInfo(data);
  };
  const logout = () => {
    localStorage.removeItem("userInfo");
    setUserInfo(null);
  };

  return <AuthContext.Provider value={{ userInfo, login, logout }}>{children}</AuthContext.Provider>;
};
