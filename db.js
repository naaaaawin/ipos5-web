import mysql from 'mysql2/promise';
import 'dotenv/config';
let config;
if(process.env.DATABASE_URL){ const u=new URL(process.env.DATABASE_URL); config={host:u.hostname,port:Number(u.port||3306),user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),database:u.pathname.replace(/^\//,''),waitForConnections:true,connectionLimit:5,queueLimit:0,ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:true}:undefined}; }
else config={host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME,waitForConnections:true,connectionLimit:5,queueLimit:0,ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:true}:undefined};
export const pool=mysql.createPool(config);
