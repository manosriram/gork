# WorkManager (which Glance widgets run on) creates its database and input mergers by name; R8 can't see that.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
-keep class * extends androidx.work.ListenableWorker { <init>(...); }
# Glance creates widget click callbacks by name.
-keep class * implements androidx.glance.appwidget.action.ActionCallback { <init>(); }
