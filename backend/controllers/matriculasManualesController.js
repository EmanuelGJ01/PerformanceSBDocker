// controllers/matriculasManualesController.js
import pool from "../db/postgresPool.js";
import bcrypt from "bcrypt";

export const crearMatriculaManual = async (req, res) => {
  const client = await pool.connect();
  const { 
    // Usuario existente (flujo actual frontend)
    id_usuario,

    // Datos del usuario
    nombre_completo,
    email,
    telefono,
    documento,
    tipo_documento,
    fecha_nacimiento,

    // Datos del estudiante
    edad,
    nivel_experiencia,
    enfermedad,
    id_acudiente,

    // Datos de la matrícula
    id_clase,
    id_plan,
    fecha_matricula
  } = req.body;

  const nombreCompletoNormalizado =
    typeof nombre_completo === "string" ? nombre_completo.trim() : "";
  const emailNormalizado = typeof email === "string" ? email.trim() : "";
  const documentoNormalizado =
    typeof documento === "string" ? documento.trim() : "";

  const idUsuarioParseado = Number(id_usuario);
  const idUsuarioEnviado =
    id_usuario !== undefined && id_usuario !== null && String(id_usuario).trim() !== "";
  const idUsuarioValido = Number.isInteger(idUsuarioParseado) && idUsuarioParseado > 0;

  try {
    await client.query("BEGIN");

    if (!id_clase || !id_plan) {
      throw new Error("id_clase e id_plan son obligatorios");
    }

    if (idUsuarioEnviado && !idUsuarioValido) {
      throw new Error("id_usuario inválido");
    }

    let idUsuarioFinal = idUsuarioValido ? idUsuarioParseado : null;

    if (idUsuarioFinal) {
      const usuarioById = await client.query(
        "SELECT id_usuario FROM usuarios WHERE id_usuario = $1",
        [idUsuarioFinal]
      );
      if (usuarioById.rowCount === 0) {
        throw new Error("Usuario no encontrado");
      }
    } else {
      if (!documentoNormalizado && !emailNormalizado) {
        throw new Error("Debes enviar id_usuario o al menos documento/email");
      }

      // Verificar si el usuario ya existe
      const usuarioExistente = await client.query(
        "SELECT id_usuario FROM usuarios WHERE documento = $1 OR email = $2",
        [documentoNormalizado || null, emailNormalizado || null]
      );

      if (usuarioExistente.rowCount > 0) {
        idUsuarioFinal = usuarioExistente.rows[0].id_usuario;
      } else {
      if (!nombreCompletoNormalizado || !emailNormalizado) {
        throw new Error("Para crear usuario nuevo debes enviar nombre_completo y email");
      }

      // Crear nuevo usuario
      const hashedPassword = await bcrypt.hash("123456", 10); // Contraseña temporal
      const usuarioResult = await client.query(
        `INSERT INTO usuarios (
          nombre_completo, email, telefono, documento, tipo_documento, fecha_nacimiento, contrasena, estado
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, true)
        RETURNING id_usuario`,
        [nombreCompletoNormalizado, emailNormalizado, telefono, documentoNormalizado || null, tipo_documento, fecha_nacimiento, hashedPassword]
      );
      idUsuarioFinal = usuarioResult.rows[0].id_usuario;

      // Asignar rol "Estudiante"
      const rolEstudiante = await client.query(
        "SELECT id_rol FROM roles WHERE nombre_rol = 'Estudiante' AND estado = true"
      );
      if (rolEstudiante.rowCount > 0) {
        await client.query(
          "INSERT INTO usuario_roles (id_usuario, id_rol) VALUES ($1, $2)",
          [idUsuarioFinal, rolEstudiante.rows[0].id_rol]
        );
      }
      }
    }

    // ── Asignar rol "Estudiante" si todavía no lo tiene ─────────────────────
    const rolEstudianteRes = await client.query(
      "SELECT id_rol FROM roles WHERE LOWER(TRIM(nombre_rol)) = 'estudiante' AND estado = true"
    );
    if (rolEstudianteRes.rowCount > 0) {
      const id_rol_estudiante = rolEstudianteRes.rows[0].id_rol;
      const rolYaAsignado = await client.query(
        "SELECT 1 FROM usuario_roles WHERE id_usuario = $1 AND id_rol = $2",
        [idUsuarioFinal, id_rol_estudiante]
      );
      if (rolYaAsignado.rowCount === 0) {
        await client.query(
          "INSERT INTO usuario_roles (id_usuario, id_rol) VALUES ($1, $2)",
          [idUsuarioFinal, id_rol_estudiante]
        );
      }
    }

    // Verificar si ya es estudiante
    const estudianteExistente = await client.query(
      "SELECT id_estudiante FROM estudiantes WHERE id_usuario = $1 AND estado = 'Activo'",
      [idUsuarioFinal]
    );

    let id_estudiante;
    if (estudianteExistente.rowCount > 0) {
      id_estudiante = estudianteExistente.rows[0].id_estudiante;
    } else {
      // Crear estudiante
      const estudianteResult = await client.query(
        `INSERT INTO estudiantes (
          id_usuario, edad, nivel_experiencia, enfermedad, id_acudiente, estado
        ) VALUES ($1, $2, $3, $4, $5, 'Activo')
        RETURNING id_estudiante`,
        [idUsuarioFinal, edad, nivel_experiencia, enfermedad, id_acudiente]
      );
      id_estudiante = estudianteResult.rows[0].id_estudiante;
    }

    // Validar que no tenga matrícula activa
    const matriculaActiva = await client.query(
      "SELECT id_matricula FROM matriculas WHERE id_estudiante = $1 AND estado = 'Activa'",
      [id_estudiante]
    );
    if (matriculaActiva.rowCount > 0) {
      throw new Error("El estudiante ya tiene una matrícula activa.");
    }

    // Validar clase y plan
    const claseCheck = await client.query("SELECT id_clase FROM clases WHERE id_clase = $1", [id_clase]);
    if (claseCheck.rowCount === 0) {
      throw new Error("Clase no encontrada");
    }
    const planCheck = await client.query("SELECT id_plan FROM planes_clases WHERE id_plan = $1", [id_plan]);
    if (planCheck.rowCount === 0) {
      throw new Error("Plan no encontrado");
    }

    // Crear matrícula
    const matriculaResult = await client.query(
      `INSERT INTO matriculas (
        id_estudiante, id_clase, id_plan, fecha_matricula, estado
      ) VALUES ($1, $2, $3, $4, 'Activa')
      RETURNING *`,
      [id_estudiante, id_clase, id_plan, fecha_matricula || new Date()]
    );

    // Obtener roles actualizados del usuario para que el frontend pueda refrescar sesión
    const rolesActualizados = await client.query(
      `SELECT r.id_rol, r.nombre_rol
       FROM usuario_roles ur
       JOIN roles r ON ur.id_rol = r.id_rol
       WHERE ur.id_usuario = $1`,
      [idUsuarioFinal]
    );

    await client.query("COMMIT");

    res.status(201).json({
      mensaje: "Matrícula manual creada correctamente",
      matricula: matriculaResult.rows[0],
      id_usuario: idUsuarioFinal,
      roles: rolesActualizados.rows
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error en matrícula manual:", error);
    const mensaje = error.message || "Error al crear matrícula manual";
    const mensajeLower = mensaje.toLowerCase();
    const status =
      mensajeLower.includes("obligatorios") ||
      mensajeLower.includes("no encontrado") ||
      mensajeLower.includes("matrícula activa") ||
      mensajeLower.includes("inválido") ||
      mensajeLower.includes("debes enviar") ||
      mensajeLower.includes("para crear usuario nuevo")
        ? 400
        : 500;
    res.status(status).json({ mensaje });
  } finally {
    client.release();
  }
};